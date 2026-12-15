(function (root) {
  'use strict';

  const MIN_SIDE = 256, SMALL_SIDE = 512, MAX_RATIO = 2;

  function bytes(data, length) {
    return (data instanceof Uint8Array || data instanceof Uint8ClampedArray) && data.length === length;
  }

  function checkImage(image) {
    if (!image || !Number.isInteger(image.width) || !Number.isInteger(image.height)
        || image.width < 1 || image.height < 1 || !bytes(image.data, image.width * image.height * 4)) {
      throw new TypeError('请提供有效的 RGBA 图像。');
    }
  }

  function checkMasks(edit, protect, width, height) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
        || !bytes(edit, width * height) || !bytes(protect, width * height)) {
      throw new TypeError('修改和保护蒙版必须与原图尺寸一致。');
    }
  }

  function checkBox(box, width, height) {
    if (!box || ![box.x, box.y, box.width, box.height].every(Number.isInteger)
        || box.x < 0 || box.y < 0 || box.width <= 0 || box.height <= 0
        || box.x + box.width > width || box.y + box.height > height) {
      throw new RangeError('局部区域必须在原图范围内。');
    }
  }

  function raster(width, height) {
    if (typeof ImageData === 'function') return new ImageData(width, height);
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }

  function cropBox(edit, protect, w, h, repair) {
    let left = w, top = h, right = 0, bottom = 0;
    for (let y = 0; y < h; y++) {
      const start = y * w;
      let a = start, b = start + w - 1;
      while (a <= b && (!edit[a] || protect[a])) a++;
      if (a > b) continue;
      while (!edit[b] || protect[b]) b--;
      left = Math.min(left, a - start);
      right = Math.max(right, b - start + 1);
      top = Math.min(top, y);
      bottom = y + 1;
    }
    if (!bottom) throw new RangeError('请先画出修改区域，并确保选区没有被完全保护。');

    // Small subjects need visible examples of the surrounding surface on
    // both sides. Cap the extra context so it cannot force a large downscale.
    const small = Math.max(w, h) <= SMALL_SIDE;
    const sw = right - left, sh = bottom - top;
    const context = Math.min(384, 4 * Math.min(sw, sh));
    const padded = (n, size) => small ? size : Math.min(size, Math.max(MIN_SIDE, context, n + 2 * Math.ceil(n / 4)));
    let width = padded(sw, w), height = padded(sh, h);
    // For a tall/wide object, a narrow crop hides the scene on either side.
    // Give the model more context without enlarging the writable mask.
    if (repair) {
      const side = Math.min(1024,Math.max(width,height));
      width = Math.min(w,Math.max(width,side));
      height = Math.min(h,Math.max(height,side));
    }
    // Expand the short side first. If the canvas is too thin, trim only
    // surplus context on the long side. Never cut into the selection.
    width = Math.min(w, Math.max(width, Math.ceil(height / MAX_RATIO)));
    height = Math.min(h, Math.max(height, Math.ceil(width / MAX_RATIO)));
    width = Math.min(width, Math.max(sw, MIN_SIDE, height * MAX_RATIO));
    height = Math.min(height, Math.max(sh, MIN_SIDE, width * MAX_RATIO));

    const x = Math.max(0, Math.min(w - width, Math.floor((left + right - width) / 2)));
    const y = Math.max(0, Math.min(h - height, Math.floor((top + bottom - height) / 2)));
    return { x, y, width, height };
  }

  function prepare(base, edit, protect, {repair = false} = {}) {
    checkImage(base);
    checkMasks(edit, protect, base.width, base.height);
    const box = cropBox(edit, protect, base.width, base.height, repair);
    const { x, y, width, height } = box;
    const image = raster(width, height), mask = raster(width, height);
    for (let row = 0, j = 0; row < height; row++) {
      const start = (y + row) * base.width + x;
      // Copy straight bytes, including hidden RGB in transparent pixels.
      image.data.set(base.data.subarray(start * 4, (start + width) * 4), j);
      for (let p = start; p < start + width; p++, j += 4) {
        const white = edit[p] && !protect[p] ? 255 : 0;
        mask.data[j] = mask.data[j + 1] = mask.data[j + 2] = white;
        mask.data[j + 3] = 255;
      }
    }
    return { box, image, mask };
  }

  // Protected pixels are anchors for alignment. Color estimation needs a
  // separate label because these pixels must neither be sampled nor edited.
  const PROTECTED = 128;
  function selection(edit, protect, imageWidth, box, markProtected = false) {
    const imageHeight = edit?.length / imageWidth;
    checkMasks(edit, protect, imageWidth, imageHeight);
    checkBox(box, imageWidth, imageHeight);
    const { x, y, width, height } = box;
    const out = new Uint8Array(width * height);
    for (let row = 0, j = 0; row < height; row++) {
      const start = (y + row) * imageWidth + x;
      for (let p = start; p < start + width; p++, j++) {
        if (protect[p]) out[j] = markProtected ? PROTECTED : 0;
        else if (edit[p]) out[j] = 255;
      }
    }
    return out;
  }

  // Rebuild a complete candidate, not the final composite. Coverage describes
  // geometric validity, independent of alpha. The editor applies the masks later.
  function place(base, patch, box, coverage = null) {
    checkImage(base);
    checkImage(patch);
    checkBox(box, base.width, base.height);
    const { x, y, width, height } = box;
    if (patch.width !== width || patch.height !== height) {
      throw new RangeError('局部结果与选区裁剪尺寸不一致，请先对齐图片。');
    }
    if (coverage != null && !bytes(coverage, width * height)) {
      throw new TypeError('对齐覆盖范围与局部图片尺寸不一致。');
    }
    const result = raster(base.width, base.height), dst = result.data, src = patch.data;
    dst.set(base.data);
    for (let row = 0; row < height; row++) {
      const start = row * width, target = ((row + y) * base.width + x) * 4;
      if (!coverage) {
        dst.set(src.subarray(start * 4, (start + width) * 4), target);
        continue;
      }
      for (let p = start, j = target; p < start + width; p++, j += 4) {
        if (!coverage[p]) continue;
        const i = p * 4;
        dst[j] = src[i];
        dst[j + 1] = src[i + 1];
        dst[j + 2] = src[i + 2];
        dst[j + 3] = src[i + 3];
      }
    }
    return result;
  }

  // A small local mean of signed, premultiplied RGBA differences averages
  // out grain. A smooth ramp preserves the strongest edits without hard seams.
  // This is a blend weight, not a new mask edge, so feather isn't applied twice.
  function changeWeights(base, candidate, box) {
    checkImage(base);
    checkImage(candidate);
    if (base.width !== candidate.width || base.height !== candidate.height) {
      throw new RangeError('待比较的图片尺寸必须一致。');
    }
    checkBox(box, base.width, base.height);
    const {width:w, height:h} = box;
    const radius = Math.max(1,Math.min(6,Math.round(Math.max(w,h)/480)));
    const cols = new Float64Array(4*w);
    const weights = new Uint8Array(base.width*base.height);
    const a = base.data, b = candidate.data;
    function addRow(y,sign) {
      if (y < 0 || y >= h) return;
      let j = 4*((box.y+y)*base.width + box.x);
      for (let i = 0; i < cols.length; i+=4, j+=4) {
        const av = sign * a[j+3]/255, bv = sign * b[j+3]/255;
        for (let c = 0; c < 3; c++) cols[i+c] += b[j+c]*bv - a[j+c]*av;
        cols[i+3] += sign*(b[j+3]-a[j+3]);
      }
    }
    for (let i=0;i<radius;i++) addRow(i,1);
    const sum = new Float64Array(4);
    for (let y=0;y<h;y++) {
      addRow(y+radius,1);
      addRow(y-radius-1,-1);
      const rows = Math.min(h,y+radius+1)-Math.max(0,y-radius);
      sum.fill(0);
      for (let i=0;i<Math.min(radius,w);i++) for (let c=0;c<4;c++) sum[c]+=cols[4*i+c];
      let p = (box.y+y)*base.width+box.x;
      for (let x=0;x<w;x++,p++) {
        const enter=x+radius,leave=x-radius-1;
        let max=0;
        for (let c=0;c<4;c++) {
          if (enter<w) sum[c]+=cols[4*enter+c];
          if (leave>=0) sum[c]-=cols[4*leave+c];
          max=Math.max(max,Math.abs(sum[c]));
        }
        const delta=max/(rows*(Math.min(w,enter+1)-Math.max(0,leave+1)));
        const t=Math.max(0,Math.min(1,(delta-23)/43));
        weights[p]=Math.round(255*t*t*(3-2*t));
      }
    }
    return weights;
  }
  // Compare resize filters on the reference area, never on newly drawn
  // content. A median rejects isolated edges and small registration errors.
  function detail(image, mask) {
    const { width:w, height:h, data } = image;
    const step = Math.max(1, Math.ceil(Math.sqrt(w * h / 65536)));
    const bins = new Uint32Array(256);
    const luma = i => data[i] + 2 * data[i + 1] + data[i + 2];
    let count = 0;
    for (let y = 1; y < h - 1; y += step) {
      for (let x = 1; x < w - 1; x += step) {
        const p = y * w + x, i = p * 4;
        if (mask[p] || mask[p-1] || mask[p+1] || mask[p-w] || mask[p+w]) continue;
        if (data[i+3] !== 255 || data[i-1] !== 255 || data[i+7] !== 255 ||
            data[i-4*w+3] !== 255 || data[i+4*w+3] !== 255) continue;
        const surrounding = luma(i-4) + luma(i+4) + luma(i-4*w) + luma(i+4*w);
        bins[Math.round(Math.abs(4 * luma(i) - surrounding) / 16)]++;
        count++;
      }
    }
    if (count < 256) return null;
    let sum = 0;
    for (let i = 0; i < bins.length; i++) {
      sum += bins[i];
      if (sum * 2 >= count) return i;
    }
  }

  // Only choose between samples of the model's output. Never paste the
  // original texture or the deleted object into the reconstruction.
  function resizeGenerated(source, returned, mask, resize) {
    const { width:w, height:h } = source;
    const standard = resize(returned, w, h);
    if (returned.width < w * 1.5 || returned.height < h * 1.5) return standard;
    const target = detail(source, mask);
    if (target === null || target < 3) return standard;
    const smooth = detail(standard, mask);
    if (smooth === null || smooth >= target * .75) return standard;
    const sharp = resize(returned, w, h, 'low');
    const score = detail(sharp, mask);
    return score !== null && Math.abs(score - target) < target - smooth ? sharp : standard;
  }

  // If every corner still lands on the same pixel after rounding, use a
  // translation so registration does not filter the resized patch again.
  function registration(t, box) {
    if (!t?.ok) return t;
    const dx = Math.round(t.dx), dy = Math.round(t.dy);
    const radians = t.angle * Math.PI / 180;
    const a = Math.abs(t.scale * Math.cos(radians) - 1);
    const b = Math.abs(t.scale * Math.sin(radians));
    const x = (box.width - 1) / 2, y = (box.height - 1) / 2;
    if (Math.abs(t.dx - dx) + x * a + y * b >= .5 ||
        Math.abs(t.dy - dy) + x * b + y * a >= .5) return t;
    return { ...t, dx, dy, scale:1, angle:0 };
  }

  // Sample paired pixels only where the model was supposed to leave the
  // scene alone. Never use the old object as a reference for its replacement.
  function sampleColors(source, patch, region, coverage) {
    const {width:w, height:h, data:src} = source, ai = patch.data;
    // Bound the working grid even on full-resolution crops.
    const step = Math.max(8, Math.ceil(Math.max(w,h) / 64));
    const cols = Math.ceil(w / step), rows = Math.ceil(h / step);
    const grid = [], refs = [];
    const bins = Array.from({length:6}, () => new Uint32Array(256));
    function median(bin, n) {
      let sum = 0;
      for (let i=0; i<bin.length; i++) {
        sum += bin[i];
        if (sum * 2 >= n) return i;
      }
    }
    let samples = 0;
    for (let gy=0; gy<rows; gy++) for (let gx=0; gx<cols; gx++) {
      const cell = {gx, gy, color:[0,0,0], shift:[0,0,0], selected:false};
      grid.push(cell);
      const x0 = gx*step, x1 = Math.min(w, x0+step);
      const y0 = gy*step, y1 = Math.min(h, y0+step);
      for (const bin of bins) bin.fill(0);
      let valid = 0, pairs = 0;
      for (let y=y0; y<y1; y++) for (let p=y*w+x0; p<y*w+x1; p++) {
        const i = p*4;
        if ((coverage && !coverage[p]) || ai[i+3] !== 255 || region[p] === PROTECTED) continue;
        valid++;
        if (region[p] === 255) cell.selected = true;
        for (let c=0; c<3; c++) bins[c][ai[i+c]]++;
        if (region[p] || src[i+3] !== 255) continue;
        const r = src[i]-ai[i], g = src[i+1]-ai[i+1], b = src[i+2]-ai[i+2];
        // Reject large differences at displaced edges and redrawn objects.
        if (Math.max(Math.abs(r),Math.abs(g),Math.abs(b)) > 56) continue;
        bins[3][128+r]++; bins[4][128+g]++; bins[5][128+b]++;
        pairs++;
      }
      if (!valid) continue;
      for (let c=0; c<3; c++) cell.color[c] = median(bins[c],valid);
      if (pairs < Math.max(16,(x1-x0)*(y1-y0)*.55)) continue;
      const delta = [0,1,2].map(c => median(bins[c+3],pairs)-128);
      if (delta.some(d => Math.abs(d) > 36)) continue;
      refs.push({gx, gy, color:cell.color, delta});
      samples += pairs;
    }
    if (samples < 256 || refs.length < 4 || !refs.some(ref => ref.delta.some(d => Math.abs(d) >= 2))) return null;
    return {grid,refs,cols,rows,step};
  }

  // Interpolate the offsets of nearby, similarly colored surfaces. A
  // newly introduced subject with no matching reference keeps its color.
  function interpolateColors({grid, refs, cols, rows}) {
    // Only cells that can contribute to a selected pixel need interpolation.
    const needed = new Uint8Array(grid.length);
    for (const {gx,gy,selected} of grid) {
      if (!selected) continue;
      for (let y = Math.max(gy-1,0); y <= Math.min(gy+1,rows-1); y++) {
        needed.fill(1,y*cols+Math.max(gx-1,0),y*cols+Math.min(gx+2,cols));
      }
    }
    for (let index=0; index<grid.length; index++) {
      if (!needed[index]) continue;
      const cell = grid[index];
      const {gx,gy,color,shift} = cell;
      let total = 0, support = 0;
      for (const ref of refs) {
        const diff = (color[0]-ref.color[0])**2 + (color[1]-ref.color[1])**2 + (color[2]-ref.color[2])**2;
        if (diff >= 72*72) continue;
        const distance = (gx-ref.gx)**2 + (gy-ref.gy)**2;
        const affinity = 1 - diff / (72*72);
        const factor = affinity * affinity / (6+distance);
        const weight = factor * factor;
        for (let c=0; c<3; c++) shift[c] += weight * ref.delta[c];
        total += weight;
        support += affinity**2 * Math.min(1,144/(1+distance));
      }
      if (total) {
        const gain = Math.min(1,support/5) / total;
        for (let c=0; c<3; c++) shift[c] *= gain;
      }
    }
  }

  // Bilinear interpolation changes the underlying hue gradually without
  // smoothing the AI pixels or mixing the removed silhouette back in.
  function matchColor(source, patch, region, coverage = null) {
    checkImage(source);
    checkImage(patch);
    const {width:w, height:h, data:ai} = patch;
    if (source.width !== w || source.height !== h || !bytes(region,w*h) ||
        (coverage != null && !bytes(coverage,w*h))) throw new RangeError('校色范围与图像尺寸不一致。');
    if (!region.includes(255) || !region.includes(0)) return patch;
    const samples = sampleColors(source,patch,region,coverage);
    if (!samples) return patch;
    interpolateColors(samples);
    const {grid,cols,rows,step} = samples;
    let result = null;
    for (let y=0; y<h; y++) {
      const gy = Math.max(0,(y+.5)/step-.5), top = Math.floor(gy), fy = gy-top;
      const upper = top*cols, lower = Math.min(rows-1,top+1)*cols;
      for (let x=0, p=y*w; x<w; x++, p++) {
        const i = p*4;
        if (region[p] !== 255 || (coverage && !coverage[p]) || ai[i+3] !== 255) continue;
        const gx = Math.max(0,(x+.5)/step-.5), left = Math.floor(gx), fx = gx-left;
        const right = Math.min(cols-1,left+1);
        const a = grid[upper+left], b = grid[upper+right], d = grid[lower+left], e = grid[lower+right];
        const wa = (1-fx)*(1-fy), wb = fx*(1-fy), wd = (1-fx)*fy, we = fx*fy;
        let gap = 0;
        for (let c=0; c<3; c++) {
          const local = wa*a.color[c] + wb*b.color[c] + wd*d.color[c] + we*e.color[c];
          gap = Math.max(gap, Math.abs(ai[i+c]-local));
        }
        const strength = Math.max(0,Math.min(1,(96-gap)/48));
        for (let c=0; c<3; c++) {
          const adjustment = strength * (wa*a.shift[c] + wb*b.shift[c] + wd*d.shift[c] + we*e.shift[c]);
          if (Math.abs(adjustment) < 1.5) continue;
          if (!result) {
            result = raster(w,h);
            result.data.set(ai);
          }
          result.data[i+c] = ai[i+c] + adjustment;
        }
      }
    }
    return result || patch;
  }

  // Measure fine luminance detail on the unchanged reference surface. A
  // synthetic, deterministic noise term restores only the missing variance.
  // Never sample the original subject as texture for the new background.
  function matchGrain(source,patch,region,coverage) {
    const target = detail(source,region);
    if (!target || target < 3) return patch;
    const actual = detail(patch,region);
    if (actual === null || actual >= target-1) return patch;
    const deviation = Math.min(10,1.3*Math.sqrt(target*target-actual*actual));
    const result = raster(patch.width,patch.height);
    result.data.set(patch.data);
    let state = 173;
    function sample() {
      state = (Math.imul(state,1664525)+1013904223) >>> 0;
      return state / 4294967296;
    }
    for (let p=0; p<region.length; p++) {
      const i = 4*p;
      if (region[p]!==255 || (coverage && !coverage[p]) || result.data[i+3]!==255) continue;
      const noise = (sample()+sample()-1)*Math.sqrt(6)*deviation;
      for (let c=0;c<3;c++) result.data[i+c] += noise;
    }
    return result;
  }

  // Image-to-image prompts use normalized coordinates on the sent crop.
  // Send the stencil too whenever the bounding box contains an unselected pixel.
  function promptRegion(mask) {
    checkImage(mask);
    const {width,height,data} = mask;
    let left = width, right = 0, top = height, bottom = 0, count = 0;
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i += 4) {
        if (!data[i]) continue;
        count++;
        left = Math.min(left,x);
        top = Math.min(top,y);
        right = Math.max(right,x+1);
        bottom = y+1;
      }
    }
    if (!count) throw new Error('请先画出修改区。');
    const coord = (n,size) => Math.min(999,Math.round(n*1000/size));
    return {
      bbox:[coord(left,width),coord(top,height),coord(right,width),coord(bottom,height)],
      rectangular:count === (right-left)*(bottom-top)
    };
  }

  root.EditPatch = { prepare, selection, place, changeWeights, resizeGenerated, registration, matchColor, matchGrain, promptRegion };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.EditPatch;
})(globalThis);
