(function (root) {
  'use strict';

  function raster(x, y, width, height) {
    const mask = new Uint8Array(width * height);
    return { x, y, width, height, mask, data:new Uint8ClampedArray(4 * mask.length) };
  }

  // Keep the binary footprint independent of alpha. A selected transparent
  // pixel can have meaningful RGB bytes that should survive a translation.
  function cut(base, edit, protect) {
    const { width:w, height:h, data } = base;
    if (data.length !== 4*w*h || edit.length !== w*h || (protect && protect.length !== w*h)) {
      throw new RangeError('移动选区与图像尺寸不一致。');
    }
    let left = w, right = 0, top = h, bottom = 0;
    for (let y = 0, p = 0; y < h; y++, p+=w) {
      let l = 0, r = w;
      while (l < r && (!edit[p+l] || protect?.[p+l])) l++;
      if (l === r) continue;
      while (!edit[p+r-1] || protect?.[p+r-1]) r--;
      left = Math.min(left,l);
      right = Math.max(right,r);
      top = Math.min(top,y);
      bottom = y+1;
    }
    if (!bottom) return null;
    const out = raster(left,top,right-left,bottom-top);
    for (let y = top, i = 0; y < bottom; y++) {
      for (let p = y*w+left; p < y*w+right; p++, i++) {
        if (!edit[p] || protect?.[p]) continue;
        out.mask[i] = 1;
        for (let c = 0; c < 4; c++) out.data[4*i+c] = data[4*p+c];
      }
    }
    return out;
  }

  function translate(piece, dx, dy, W, H) {
    const { width:w, height:h, mask, data } = piece;
    const x = piece.x+dx, y = piece.y+dy;
    // The common drag path reuses immutable pixel buffers.
    if (x >= 0 && y >= 0 && x+w <= W && y+h <= H) return { ...piece, x, y };
    const l = Math.max(0,-x), r = Math.min(w,W-x);
    const t = Math.max(0,-y), b = Math.min(h,H-y);
    if (l >= r || t >= b) return null;
    const out = raster(x+l,y+t,r-l,b-t);
    for (let row = t, i = 0; row < b; row++, i+=out.width) {
      const start = row*w+l, end = row*w+r;
      out.mask.set(mask.subarray(start,end),i);
      out.data.set(data.subarray(start*4,end*4),i*4);
    }
    return out.mask.includes(1) ? out : null;
  }

  // Invert about the original cut's geometric center, never a previous
  // transformed or clipped preview. All output positions are in canvas pixels.
  function transform(piece, { dx=0, dy=0, scale=1, angle=0 }, W, H) {
    if (![dx,dy,scale,angle].every(Number.isFinite) || scale <= 0) {
      throw new RangeError('请输入有效的位移、缩放和旋转角度。');
    }
    angle %= 360;
    if (scale === 1 && !angle && Number.isInteger(dx) && Number.isInteger(dy)) {
      return translate(piece,dx,dy,W,H);
    }
    const { width:w, height:h, data, mask } = piece;
    const radians = angle * Math.PI / 180;
    const cos = angle % 90 ? Math.cos(radians) : Math.round(Math.cos(radians));
    const sin = angle % 90 ? Math.sin(radians) : Math.round(Math.sin(radians));
    const cx = piece.x + w/2 + dx, cy = piece.y + h/2 + dy;
    const rx = (w*Math.abs(cos) + h*Math.abs(sin)) * scale/2;
    const ry = (w*Math.abs(sin) + h*Math.abs(cos)) * scale/2;
    const left = Math.max(0,Math.floor(cx-rx)), right = Math.min(W,Math.ceil(cx+rx));
    const top = Math.max(0,Math.floor(cy-ry)), bottom = Math.min(H,Math.ceil(cy+ry));
    if (left >= right || top >= bottom) return null;
    const out = raster(left,top,right-left,bottom-top);

    // Supersample reductions. In particular, a striped pattern should not turn
    // into a single stripe when translating a reduced layer by one pixel.
    const n = Math.min(16,Math.ceil(1/scale));
    const a = cos/scale, b = sin/scale;
    const offsets = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const u = (i+.5)/n - .5, v = (j+.5)/n - .5;
        offsets.push({ x:u*a+v*b, y:v*a-u*b });
      }
    }
    for (let y = top, p = 0; y < bottom; y++) {
      const ux = (w-1)/2 + (y+.5-cy)*b;
      const vy = (h-1)/2 + (y+.5-cy)*a;
      for (let x = left; x < right; x++, p++) {
        const u = ux + (x+.5-cx)*a, v = vy - (x+.5-cx)*b;
        let r = 0, g = 0, blue = 0, alpha = 0;
        for (const offset of offsets) {
          const sx = u + offset.x, sy = v + offset.y;
          if (sx <= -1 || sx >= w || sy <= -1 || sy >= h) continue;
          // Bilinear samples use premultiplied colors. Account for the actual
          // outer edge when enlarged, so a solid cut does not fade inward.
          const f = Math.min(1,.5 + scale*n * Math.min(sx+.5,w-.5-sx));
          const t = Math.min(1,.5 + scale*n * Math.min(sy+.5,h-.5-sy));
          if (f <= 0 || t <= 0) continue;
          const ax = Math.max(0,Math.min(w-1,sx)), ay = Math.max(0,Math.min(h-1,sy));
          const ix = Math.floor(ax), iy = Math.floor(ay);
          const fx = ax-ix, fy = ay-iy;
          const i = (iy*w+ix)*4, j = fx ? i+4 : i;
          const k = fy ? i+4*w : i, l = k+j-i;
          // A protection clip can change the mask without copying its RGBA.
          const wi = mask[i>>2] ? (1-fx)*(1-fy)*data[i+3] : 0;
          const wj = mask[j>>2] ? fx*(1-fy)*data[j+3] : 0;
          const wk = mask[k>>2] ? (1-fx)*fy*data[k+3] : 0;
          const wl = mask[l>>2] ? fx*fy*data[l+3] : 0;
          const weight = f*t;
          alpha += (wi+wj+wk+wl)*weight;
          r += (wi*data[i]+wj*data[j]+wk*data[k]+wl*data[l])*weight;
          g += (wi*data[i+1]+wj*data[j+1]+wk*data[k+1]+wl*data[l+1])*weight;
          blue += (wi*data[i+2]+wj*data[j+2]+wk*data[k+2]+wl*data[l+2])*weight;
        }
        const q = p*4;
        out.data[q+3] = alpha/(n*n);
        if (!out.data[q+3]) continue;
        out.mask[p] = 1;
        out.data[q] = r/alpha;
        out.data[q+1] = g/alpha;
        out.data[q+2] = blue/alpha;
      }
    }
    return out.mask.includes(1) ? out : null;
  }

  // The gap is only a preview. Do not invent a background or send the
  // transparent placeholder to an image model in place of the original.
  function gap(piece) {
    return { ...piece, data:new Uint8ClampedArray(piece.data.length) };
  }

  // Reject an unchanged or empty response before adding any grain. If the
  // placed object covers the entire source, check the surrounding area.
  function changed(base, patch, edit, origin, {box,coverage,light} = {}) {
    const { x=0, y=0 } = box || {};
    const { width, height, data:b } = patch;
    const a = base.data;
    let count=0, different=0, surrounding=false;
    for (let row=0,i=0; row<height; row++) {
      let p=(row+y)*base.width+x;
      for (let col=0; col<width; col++,i++,p++) {
        if (!origin[p] && !light?.[p]) continue;
        const exposed = origin[p] && edit[p];
        if (exposed) count++;
        const j=i*4, k=p*4;
        if (!b[j+3] || (coverage && !coverage[i])) continue;
        if (Math.max(Math.abs(a[k]-b[j]),Math.abs(a[k+1]-b[j+1]),
            Math.abs(a[k+2]-b[j+2]),Math.abs(a[k+3]-b[j+3])) <= 3) continue;
        if (exposed) different++;
        else surrounding=true;
      }
    }
    return count ? different>=Math.ceil(count*.01) : surrounding;
  }

  root.MoveRaster = { cut, transform, gap, changed };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.MoveRaster;
})(globalThis);
