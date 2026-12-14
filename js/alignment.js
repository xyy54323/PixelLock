// Match stable corners outside the edit mask. All fitted transforms map base
// pixels to candidate pixels; the inverse returned below is the drawing transform.
(function (root) {
  'use strict';

  const radius = 4;
  const side = 2 * radius + 1;
  const area = side * side;
  const identity = { a: 1, b: 0, x: 0, y: 0 };

  function gray(image) {
    const { width, height, data } = image;
    const pixels = new Float32Array(width * height);
    for (let i = 0, p = 0; i < pixels.length; i++, p += 4) {
      const luma = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      pixels[i] = 128 + (luma - 128) * (data[p + 3] / 255);
    }
    return pixels;
  }

  // Binomial filter centered on each pair of samples. Keep the true image
  // center even when halving an odd width or height.
  function half({ w, h, base, candidate, mask, cx, cy }) {
    const width = w >> 1, height = h >> 1;
    const count = width * height;
    const reduced = {
      w: width, h: height, cx: (cx - 0.5) / 2, cy: (cy - 0.5) / 2,
      base: new Float32Array(count), candidate: new Float32Array(count),
      mask: mask && new Uint8Array(count)
    };
    const weights = [1, 3, 3, 1];
    for (let y = 0, p = 0; y < height; y++) {
      for (let x = 0; x < width; x++, p++) {
        let sumA = 0, sumB = 0, excluded = 0;
        for (let j = 0; j < 4; j++) {
          const row = Math.min(h - 1, Math.max(0, 2 * y + j - 1)) * w;
          for (let i = 0; i < 4; i++) {
            const k = row + Math.min(w - 1, Math.max(0, 2 * x + i - 1));
            const weight = weights[i] * weights[j];
            sumA += base[k] * weight;
            sumB += candidate[k] * weight;
            if (mask) excluded |= mask[k];
          }
        }
        reduced.base[p] = sumA / 64;
        reduced.candidate[p] = sumB / 64;
        if (mask) reduced.mask[p] = excluded;
      }
    }
    return reduced;
  }

  // Use one well-localized point per tile so one detailed object cannot
  // dominate registration. Straight edges have a near-zero determinant.
  function corners({ w, h, base, mask }) {
    const points = [];
    const tile = Math.max(7, Math.ceil(Math.sqrt(w * h / 120)));
    const stride = Math.min(4, Math.max(1, Math.floor(tile / 12)));
    for (let top = radius; top < h - radius; top += tile) {
      for (let left = radius; left < w - radius; left += tile) {
        let best = 8, point;
        for (let y = top; y < Math.min(top + tile, h - radius); y += stride) {
          for (let x = left; x < Math.min(left + tile, w - radius); x += stride) {
            if (mask && mask[y * w + x]) continue;
            let xx = 0, yy = 0, xy = 0;
            for (let j = -2; j <= 2; j++) {
              for (let i = -2; i <= 2; i++) {
                const p = (y + j) * w + x + i;
                const dx = base[p + 1] - base[p - 1];
                const dy = base[p + w] - base[p - w];
                xx += dx * dx;
                yy += dy * dy;
                xy += dx * dy;
              }
            }
            const score = (xx * yy - xy * xy) / (xx + yy + 1);
            if (score <= best) continue;
            if (mask) {
              let excluded = false;
              for (let j = -radius; j <= radius && !excluded; j++) {
                const start = (y + j) * w + x - radius;
                for (let k = start; k < start + side; k++) {
                  if (mask[k]) { excluded = true; break; }
                }
              }
              if (excluded) continue;
            }
            best = score;
            point = { x, y };
          }
        }
        if (point) points.push(point);
      }
    }
    return points;
  }

  // Zero-mean normalized correlation tolerates modest changes in exposure.
  function match(level, points, model, coarse) {
    const { w, h, cx, cy, base, candidate } = level;
    const rx = coarse ? Math.max(10, Math.ceil(w * 0.16 + h * 0.05)) : 4;
    const ry = coarse ? Math.max(10, Math.ceil(h * 0.16 + w * 0.05)) : 4;
    const patch = new Float32Array(area);
    const scores = new Float32Array((2 * rx + 1) * (2 * ry + 1));
    const pairs = [];
    for (const point of points) {
      const x = point.x - cx, y = point.y - cy;
      const tx = Math.round(cx + model.a * x - model.b * y + model.x);
      const ty = Math.round(cy + model.b * x + model.a * y + model.y);
      const left = Math.max(radius, tx - rx), right = Math.min(w - radius - 1, tx + rx);
      const top = Math.max(radius, ty - ry), bottom = Math.min(h - radius - 1, ty + ry);
      const pitch = right - left + 1;
      let mean = 0, norm = 0;
      for (let j = -radius, k = 0; j <= radius; j++) {
        const start = (point.y + j) * w + point.x - radius;
        for (let i = 0; i < side; i++) mean += patch[k++] = base[start + i];
      }
      for (let k = 0; k < area; k++) {
        patch[k] -= mean / area;
        norm += patch[k] * patch[k];
      }
      if (norm < 2 * area) continue;
      let peak = -1, u, v;
      for (let j = top, s = 0; j <= bottom; j++) {
        for (let i = left; i <= right; i++, s++) {
          let sum = 0, square = 0, dot = 0;
          for (let row = -radius, k = 0; row <= radius; row++) {
            const start = (j + row) * w + i - radius;
            for (let col = 0; col < side; col++) {
              const value = candidate[start + col];
              sum += value;
              square += value * value;
              dot += value * patch[k++];
            }
          }
          const variance = square - sum * sum / area;
          const score = variance < area ? 0 : dot / Math.sqrt(norm * variance);
          scores[s] = score;
          if (score > peak) { peak = score; u = i; v = j; }
        }
      }
      if (peak < 0.66) continue;
      // A second, equally good peak elsewhere indicates a repeated pattern.
      if (coarse) {
        let second = -1;
        for (let j = top, s = 0; j <= bottom; j++) {
          for (let i = left; i <= right; i++, s++) {
            if (Math.abs(i - u) > 2 || Math.abs(j - v) > 2) second = Math.max(second, scores[s]);
          }
        }
        if (peak - second < 0.015) continue;
      }
      const index = (v - top) * pitch + u - left;
      function offset(delta) {
        const l = scores[index - delta], r = scores[index + delta];
        return peak > 0.99999 ? 0 : (r - l) / Math.max(1e-6, 2 * (2 * peak - l - r));
      }
      pairs.push({
        x, y, score: Math.min(1, peak),
        u: u - cx + (u > left && u < right ? offset(1) : 0),
        v: v - cy + (v > top && v < bottom ? offset(pitch) : 0)
      });
    }
    return pairs;
  }

  function residual(m, p) {
    const dx = m.a * p.x - m.b * p.y + m.x - p.u;
    const dy = m.b * p.x + m.a * p.y + m.y - p.v;
    return dx * dx + dy * dy;
  }

  function plausible(m) {
    const scale = Math.hypot(m.a, m.b);
    return scale > 0.81 && scale < 1.23 && m.a > 0 && Math.abs(m.b / m.a) < 0.18;
  }

  // Two points determine a similarity transform. The bounded number of tiles
  // makes testing every pair inexpensive and deterministic.
  function consensus(pairs, minDistance) {
    let best = 0, model;
    for (let i = 0; i < pairs.length; i++) {
      const p = pairs[i];
      for (let j = 0; j < i; j++) {
        const q = pairs[j], x = p.x - q.x, y = p.y - q.y;
        const norm = x * x + y * y;
        if (norm < minDistance * minDistance) continue;
        const a = ((p.u - q.u) * x + (p.v - q.v) * y) / norm;
        const b = ((p.v - q.v) * x - (p.u - q.u) * y) / norm;
        const m = { a, b, x: p.u - a * p.x + b * p.y, y: p.v - b * p.x - a * p.y };
        if (!plausible(m)) continue;
        let sum = 0;
        for (const pair of pairs) sum += pair.score * Math.max(0, 1 - residual(m, pair) / 4);
        if (sum > best) { best = sum; model = m; }
      }
    }
    return model;
  }

  function fit(pairs) {
    let x = 0, y = 0, u = 0, v = 0;
    for (const p of pairs) { x += p.x; y += p.y; u += p.u; v += p.v; }
    x /= pairs.length; y /= pairs.length; u /= pairs.length; v /= pairs.length;
    let dot = 0, cross = 0, norm = 0;
    for (const p of pairs) {
      const dx = p.x - x, dy = p.y - y;
      dot += dx * (p.u - u) + dy * (p.v - v);
      cross += dx * (p.v - v) - dy * (p.u - u);
      norm += dx * dx + dy * dy;
    }
    const a = dot / norm, b = cross / norm;
    return { a, b, x: u - a * x + b * y, y: v - b * x - a * y };
  }

  function failure(reason) {
    return { ok: false, dx: 0, dy: 0, scale: 1, angle: 0, confidence: 0, reason };
  }

  function estimate(base, candidate, mask) {
    const { width: w, height: h } = base;
    if (candidate.width !== w || candidate.height !== h || (mask && mask.length !== w * h)) {
      return failure('图片与蒙版的尺寸不一致');
    }
    if (Math.min(w, h) < 24) return failure('图片尺寸太小，请手动对齐');
    const levels = [{
      w, h, base: gray(base), candidate: gray(candidate), mask,
      cx: (w - 1) / 2, cy: (h - 1) / 2
    }];
    let level = levels[0];
    while (Math.max(level.w, level.h) > 224 && Math.min(level.w, level.h) >= 128) {
      level = half(level);
      levels.push(level);
    }
    let model = identity, confidence;
    while (levels.length) {
      const coarse = model === identity;
      level = levels.pop();
      const points = corners(level);
      if (points.length < 4) return failure('选区外特征不足，请缩小选区或手动对齐');
      if (!coarse) model = { ...model, x: model.x * 2, y: model.y * 2 };
      const pairs = match(level, points, model, coarse);
      const required = Math.max(4, Math.ceil(points.length * (coarse ? 0.12 : 0.2)));
      const unreliable = '没有找到可靠的对应位置，请手动对齐';
      if (pairs.length < required) return failure(unreliable);
      model = consensus(pairs, Math.min(level.w, level.h) * 0.12);
      if (!model) return failure(unreliable);
      let inliers;
      for (const tolerance of [2, 1.25]) {
        inliers = pairs.filter(p => residual(model, p) < tolerance * tolerance);
        if (inliers.length < required || inliers.length < pairs.length * 0.35) return failure(unreliable);
        model = fit(inliers);
        if (!plausible(model)) return failure(unreliable);
      }
      confidence = inliers.reduce((sum, p) => sum + p.score, 0) / points.length;
      // A majority of exact matches means no interpolation is needed. Avoid
      // blurring a translated image because a few edge patches were clipped.
      if (!levels.length) {
        const dx = Math.round(model.x), dy = Math.round(model.y);
        const exact = inliers.filter(p => p.u - p.x === dx && p.v - p.y === dy);
        // Tiny images offer few independent points. Reject coincidental
        // agreements unless the match is exact or covers much of the image.
        if (exact.length < 4 && confidence < (inliers.length < 8 ? 0.45 : 0.2)) {
          return failure(unreliable);
        }
        if (exact.length > inliers.length * 0.6) model = { a: 1, b: 0, x: dx, y: dy };
      }
    }
    const { a, b, x, y } = model;
    const norm = a * a + b * b;
    const round = (value, digits) => Number(value.toFixed(digits)) || 0;
    return {
      ok: true,
      dx: round(-(a * x + b * y) / norm, 3),
      dy: round((b * x - a * y) / norm, 3),
      angle: round(-Math.atan2(b, a) * 180 / Math.PI, 4),
      scale: round(1 / Math.sqrt(norm), 6),
      confidence: round(confidence, 3), reason: ''
    };
  }

  root.ImageAlign = { estimate };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ImageAlign;
})(globalThis);
