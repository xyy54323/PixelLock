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

  // Use actual known pixels around the outline, including the edges of holes.
  // Deterministic reservoir sampling bounds work even for noisy, sparse masks.
  function border(base, piece) {
    const { x, y, width:w, height:h, mask } = piece;
    const samples = [];
    let count = 0, seed = 127;
    function take(i,j) {
      if (i+x < 0 || i+x >= base.width || j+y < 0 || j+y >= base.height) return;
      count++;
      seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
      const s = count <= 512 ? count-1 : Math.floor((seed / 4294967296)*count);
      if (s < 512) samples[s] = { i, j, p:4*((y+j)*base.width+x+i) };
    }
    for (let j = 0, k = 0; j < h; j++) {
      for (let i = 0; i < w; i++, k++) {
        if (!mask[k]) continue;
        if (!i || !mask[k-1]) take(i-1,j);
        if (i === w-1 || !mask[k+1]) take(i+1,j);
        if (!j || !mask[k-w]) take(i,j-1);
        if (j === h-1 || !mask[k+w]) take(i,j+1);
      }
    }
    return samples;
  }

  // Find one coherent texture patch whose edges agree with the surrounding
  // scene. Neither the donor nor its calibration ring may sample the subject.
  function donor(base, piece, samples) {
    const { x, y, width:w, height:h } = piece;
    const { data, width:W, height:H } = base;
    let best = 3*52*samples.length, winner = 0;
    for (let j = -12; j <= 12; j++) {
      const dy = Math.round(j*(h+1)/6);
      if (y+dy < 0 || y+dy+h > H) continue;
      for (let i = -12; i <= 12; i++) {
        const dx = Math.round(i*(w+1)/6);
        if (x+dx < 0 || x+dx+w > W || (Math.abs(dx) <= w && Math.abs(dy) <= h)) continue;
        if ((x && x+dx === 0) || (x+w < W && x+dx+w === W) ||
            (y && y+dy === 0) || (y+h < H && y+dy+h === H)) continue;
        const offset = 4*(dy*W+dx);
        let score = Math.hypot(i,j)*.1*samples.length;
        for (const { p } of samples) {
          const q = p+offset;
          const a = data[p+3]/255, b = data[q+3]/255;
          score += Math.abs(data[p]*a-data[q]*b) + Math.abs(data[p+1]*a-data[q+1]*b) +
            Math.abs(data[p+2]*a-data[q+2]*b) + 3*Math.abs(data[p+3]-data[q+3]);
          if (score >= best) break;
        }
        if (score < best) {
          best = score;
          winner = offset;
        }
      }
    }
    return winner;
  }

  // Extend the boundary's low-frequency color correction across a small grid.
  // If no clean donor fits, interpolate the surrounding colors themselves.
  function fill(base, piece) {
    const { x, y, width:w, height:h, mask } = piece;
    const src = base.data, data = new Uint8ClampedArray(4*w*h);
    const out = { ...piece, data };
    const samples = border(base,piece);
    if (!samples.length) return out; // No context when moving the whole canvas.
    const offset = donor(base,piece,samples);
    const lo = [255,255,255,255], hi = [0,0,0,0];
    for (const sample of samples) {
      const { p } = sample, q = p+offset;
      sample.delta = [];
      for (let c = 0; c < 4; c++) {
        const value = c === 3 ? src[p+3] : src[p+c]*src[p+3]/255;
        const from = c === 3 ? src[q+3] : src[q+c]*src[q+3]/255;
        lo[c] = Math.min(lo[c],value);
        hi[c] = Math.max(hi[c],value);
        sample.delta.push(offset ? value-from : value);
      }
    }
    const step = Math.max(1, Math.ceil(Math.max(w,h)/64));
    const stride = Math.ceil((w-1)/step)+2;
    const grid = new Float32Array(stride * (Math.ceil((h-1)/step)+2) * 4);
    for (let j = 0, k = 0; k < grid.length; j+=step) {
      for (let i = 0; i < stride*step; i+=step, k+=4) {
        let sum = 0;
        for (const sample of samples) {
          const d = (i-sample.i)**2 + (j-sample.j)**2 + 4;
          const weight = 1/(d*Math.sqrt(d));
          sum += weight;
          for (let c = 0; c < 4; c++) grid[k+c] += sample.delta[c]*weight;
        }
        for (let c = 0; c < 4; c++) grid[k+c] /= sum;
      }
    }
    for (let j = 0, k = 0; j < h; j++) {
      const row = Math.floor(j/step), fy = j/step-row;
      const donorRow = 4*((y+j)*base.width+x)+offset;
      for (let i = 0; i < w; i++, k++) {
        if (!mask[k]) continue;
        const col = Math.floor(i/step), fx = i/step-col;
        const p = (row*stride + col)*4, q = p+stride*4;
        const s = donorRow+4*i;
        let alpha;
        for (let c = 3; c >= 0; c--) {
          const top = grid[p+c]*(1-fx) + grid[p+c+4]*fx;
          const bottom = grid[q+c]*(1-fx) + grid[q+c+4]*fx;
          const texture = offset ? (c === 3 ? src[s+3] : src[s+c]*src[s+3]/255) : 0;
          // Limit unrelated colors and alpha that occur only inside the donor.
          const value = Math.min(hi[c],Math.max(lo[c],texture+top*(1-fy)+bottom*fy));
          if (c === 3) alpha = value;
          data[4*k+c] = c === 3 ? alpha : alpha ? 255*value/alpha : 0;
        }
      }
    }
    return out;
  }

  root.MoveRaster = { cut, transform, fill };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.MoveRaster;
})(globalThis);
