(function (root) {
  'use strict';

  function bytes(buffer, length) {
    return (buffer instanceof Uint8Array || buffer instanceof Uint8ClampedArray)
      && buffer.length === length;
  }

  function validate(base, other, edit, protect, coverage) {
    const { width, height } = base;
    const size = width * height;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
        || width !== other.width || height !== other.height
        || !bytes(base.data, size * 4) || !bytes(other.data, size * 4)) {
      throw new TypeError('两张图片必须具有相同的尺寸和有效的 RGBA 像素。');
    }
    if (!bytes(edit, size) || !bytes(protect, size) || (coverage != null && !bytes(coverage, size))) {
      throw new TypeError('蒙版与图像尺寸不一致。');
    }
  }

  // Scan the actual result independently. Include alpha and RGB of transparent pixels.
  function measure(a, b, edit, protect) {
    let selected = 0, changed = 0, outside = 0;
    for (let p = 0, i = 0; p < edit.length; p++, i += 4) {
      const allowed = edit[p] > 0 && !protect[p];
      if (allowed) selected++;
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) {
        changed++;
        if (!allowed) outside++;
      }
    }
    return { changed, outside, selected };
  }

  function inspect(base, result, edit, protect) {
    validate(base, result, edit, protect);
    return measure(base.data, result.data, edit, protect);
  }

  // One extra pixel includes the nearest outside samples. Canvas edges are not
  // mask boundaries: selecting the entire image should leave its edges opaque.
  function bounds(edit, width, height) {
    let left = width, right = 0, top = height, bottom = 0;
    for (let y = 0; y < height; y++) {
      const start = y * width;
      let l = 0, r = width;
      while (l < r && !edit[start + l]) l++;
      if (l === r) continue;
      while (!edit[start + r - 1]) r--;
      left = Math.min(left, l);
      right = Math.max(right, r);
      top = Math.min(top, y);
      bottom = y + 1;
    }
    if (!bottom) return null;
    return {
      left: Math.max(0, left - 1), right: Math.min(width, right + 1),
      top: Math.max(0, top - 1), bottom: Math.min(height, bottom + 1)
    };
  }

  // Separable Euclidean distance transform, restricted to the edit bounds.
  // Store only vertical distances and reuse horizontal scratch space per row.
  function featherRows(stride, rect, edit, protect, coverage, radius) {
    const w = rect.right - rect.left, h = rect.bottom - rect.top;
    const limit = Math.min(h + 1, Math.ceil(radius + 0.5));
    const vertical = limit <= 65535 ? new Uint16Array(w * h) : new Uint32Array(w * h);
    for (let y = 0; y < h; y++) {
      let p = (rect.top + y) * stride + rect.left;
      for (let i = y * w, end = i + w; i < end; i++, p++) {
        if (edit[p] && !protect[p] && (!coverage || coverage[p])) {
          vertical[i] = y ? Math.min(limit, vertical[i - w] + 1) : limit;
        }
      }
    }
    for (let i = vertical.length - w - 1; i >= 0; i--) {
      vertical[i] = Math.min(vertical[i], vertical[i + w] + 1);
    }

    const centers = new Int32Array(w);
    const starts = new Float64Array(w);
    const weights = new Float64Array(w);
    return function row(y) {
      const offset = (y - rect.top) * w;
      // Keep the lower envelope of (x - center)^2 + vertical[center]^2.
      let count = 0;
      for (let x = 0; x < w; x++) {
        const d = vertical[offset + x];
        if (d === limit) continue;
        let cross;
        while (count) {
          const u = centers[count - 1], v = vertical[offset + u];
          cross = (x * x + d * d - u * u - v * v) / (2 * (x - u));
          if (cross > starts[count - 1]) break;
          count--;
        }
        centers[count] = x;
        starts[count] = count ? cross : -Infinity;
        count++;
      }
      if (!count) return null;
      let k = 0;
      for (let x = 0; x < w; x++) {
        while (k + 1 < count && starts[k + 1] <= x) k++;
        const u = centers[k], dx = x - u, dy = vertical[offset + u];
        const distance = Math.sqrt(dx * dx + dy * dy);
        // The geometric edge is half a pixel from the nearest excluded center.
        const t = Math.max(0, Math.min(1, (distance - 0.5) / radius));
        weights[x] = t * t * (3 - 2 * t);
      }
      return weights;
    };
  }

  function compose(base, candidate, edit, protect, options = {}) {
    const { feather = 0, opacity = 1, coverage = null, changeWeights = null, layerOpacity = 1, capture } = options;
    validate(base, candidate, edit, protect, coverage);
    if (changeWeights && !bytes(changeWeights, edit.length)) throw new RangeError('变化权重与图像尺寸不匹配。');
    if (!Number.isFinite(feather) || feather < 0
        || !Number.isFinite(opacity) || opacity < 0 || opacity > 1
        || !Number.isFinite(layerOpacity) || layerOpacity < 0 || layerOpacity > 1) {
      throw new RangeError('羽化半径必须非负，不透明度应在 0 到 1 之间。');
    }
    const data = new Uint8ClampedArray(base.data);
    const src = candidate.data;
    const rect = opacity && bounds(edit, base.width, base.height);
    if (rect) {
      const rows = feather > 0.5 && featherRows(base.width, rect, edit, protect, coverage, feather);
      for (let y = rect.top; y < rect.bottom; y++) {
        const weights = rows && rows(y);
        let p = y * base.width + rect.left;
        for (let x = rect.left; x < rect.right; x++, p++) {
          if (!edit[p] || protect[p] || (coverage && !coverage[p])) continue;
          const i = p * 4;
          let t = opacity * (edit[p] / 255);
          if (coverage) t *= coverage[p] / 255;
          if (changeWeights) t *= changeWeights[p] / 255;
          if (!t) continue;
          if (weights) t *= weights[x - rect.left];
          if (capture) capture(x,y,t);
          t *= layerOpacity;
          if (!t) continue;
          if (t === 1) {
            data[i] = src[i];
            data[i + 1] = src[i + 1];
            data[i + 2] = src[i + 2];
            data[i + 3] = src[i + 3];
          } else {
            // Interpolate premultiplied colors, then store straight RGBA.
            const added = src[i + 3] * t;
            const alpha = data[i + 3] * (1 - t) + added;
            if (!alpha) continue;
            const ratio = added / alpha;
            for (let c = i; c < i + 3; c++) {
              data[c] = Math.round(data[c] + (src[c] - data[c]) * ratio);
            }
            data[i + 3] = Math.round(alpha);
          }
        }
      }
    }
    return { data, ...measure(base.data, data, edit, protect) };
  }

  root.ImageComposite = { compose, inspect };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ImageComposite;
})(globalThis);
