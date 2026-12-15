(function (root) {
  'use strict';

  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  // The center of a concave lasso can lie outside the object. Search inside
  // the polygon for a prompt far from its boundary, then refine locally.
  function interiorPoint(path, left, top, width, height) {
    let best = null, score = 0;
    function consider(x, y) {
      let inside = false, clearance = Infinity;
      let a = path[path.length - 1];
      for (const b of path) {
        const dx = b.x - a.x, dy = b.y - a.y;
        const u = x - a.x, v = y - a.y;
        if ((a.y > y) !== (b.y > y) && u < dx * v / dy) inside = !inside;
        const t = Math.max(0, Math.min(1, (dx * u + dy * v) / (dx * dx + dy * dy || 1)));
        clearance = Math.min(clearance, (u - t * dx) ** 2 + (v - t * dy) ** 2);
        if (clearance <= score) return;
        a = b;
      }
      if (inside) {
        best = { x, y };
        score = clearance;
      }
    }
    let dx = width / 10, dy = height / 10;
    consider(left + width / 2, top + height / 2);
    for (let i = 1; i < 10; i++) {
      for (let j = 1; j < 10; j++) consider(left + i * dx, top + j * dy);
    }
    for (let step = 0; best && step < 4; step++) {
      const { x, y } = best;
      dx /= 2;
      dy /= 2;
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) consider(x + i * dx, y + j * dy);
      }
    }
    return best;
  }

  // Sample by distance rather than pointer event count, so a pause does not
  // concentrate all the positive prompts on one part of the object.
  function resample(path, length, count) {
    const points = [];
    let segment = 1;
    for (let i = 0; i < count; i++) {
      const target = length * i / (count - 1);
      while (segment < path.length - 1 && path[segment].at < target) segment++;
      const a = path[segment - 1], b = path[segment];
      const t = (target - a.at) / (b.at - a.at);
      const point = { x:a.x + (b.x - a.x) * t, y:a.y + (b.y - a.y) * t };
      if (!points.some(other => distance(point, other) < 1e-6)) points.push(point);
    }
    return points;
  }

  function gesture(points, zoom = 1, mode) {
    if (mode !== undefined && mode !== 'lasso' && mode !== 'stroke') {
      throw new RangeError('请选择线圈或线条。');
    }
    if (!Array.isArray(points) || !points.length || !Number.isFinite(zoom) || zoom <= 0) {
      throw new RangeError('智能选择轨迹无效。');
    }
    const path = [];
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    let length = 0, area2 = 0;
    for (const point of points) {
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) throw new RangeError('选区坐标无效。');
      const { x, y } = point;
      const prev = path[path.length - 1];
      if (prev) {
        if (prev.x === x && prev.y === y) continue;
        length += distance(prev, point);
        area2 += (prev.x - path[0].x) * (y - path[0].y) - (prev.y - path[0].y) * (x - path[0].x);
      }
      path.push({ x, y, at:length });
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
    // Thresholds are in screen pixels. Prompt coordinates stay in image space.
    const width = right - left, height = bottom - top;
    if (Math.hypot(width, height) * zoom <= 4) {
      return { kind:'point', box:null, points:[{ x:path[0].x, y:path[0].y }] };
    }
    const gap = distance(path[0], path[path.length - 1]);
    // Explicit lassos close from the last point to the first. Only legacy
    // callers without a mode use the endpoint gap to infer intent.
    const loop = mode === 'lasso' || (mode === undefined && gap <= Math.max(6 / zoom, length * .2));
    if (loop && Math.min(width, height) * zoom >= 6
        && Math.abs(area2) >= .3 * width * height) {
      const inside = interiorPoint(path, left, top, width, height);
      if (inside) {
        const x = Math.floor(left), y = Math.floor(top);
        const box = { x, y, width:Math.ceil(right) - x, height:Math.ceil(bottom) - y };
        return { kind:'lasso', box, points:[inside] };
      }
    }
    if (mode === 'lasso') {
      throw new RangeError('请沿物体外侧画一个圈，或切换到「线条」沿物体划一笔。');
    }
    const count = Math.min(8, Math.max(3, 1 + Math.floor(length * zoom / 18)));
    return { kind:'stroke', box:null, points:resample(path, length, count) };
  }

  // Exact integer disk dilation in three linear passes. Only the result and
  // one row of scratch space are needed, regardless of the chosen radius.
  function expand(mask, width, height, radius) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
        || !(mask instanceof Uint8Array || mask instanceof Uint8ClampedArray)
        || mask.length !== width * height) throw new RangeError('智能选区尺寸无效。');
    if (!Number.isInteger(radius) || radius < 0 || radius > 24) throw new RangeError('扩边范围为 0 至 24 像素。');
    if (!radius) return new Uint8Array(mask);
    const out = new Uint8Array(mask.length), limit = radius + 1;
    const reach = new Uint8Array(limit);
    for (let d = 0; d <= radius; d++) reach[d] = Math.floor(Math.sqrt(radius * radius - d * d));
    for (let i = 0; i < out.length; i++) {
      if (!mask[i]) out[i] = i < width ? limit : Math.min(limit, out[i - width] + 1);
    }
    const below = new Uint8Array(width).fill(limit), delta = new Int16Array(width + 1);
    for (let row = out.length - width; row >= 0; row -= width) {
      delta.fill(0);
      for (let x = 0; x < width; x++) {
        const d = below[x] = Math.min(below[x] + 1, out[row + x]);
        if (d > radius) continue;
        // Union all horizontal chords of the disks crossing this row.
        delta[Math.max(0, x - reach[d])]++;
        delta[Math.min(width, x + reach[d] + 1)]--;
      }
      for (let x = 0, sum = 0; x < width; x++) {
        sum += delta[x];
        out[row + x] = sum > 0 ? 255 : 0;
      }
    }
    return out;
  }

  // SAM sometimes stops just inside an ink outline. Follow short runs out
  // from the original boundary, stopping at the first clear transition to
  // a brighter background. Never use recovered pixels as new seeds.
  function recoverOutline(mask, image, crop, protect, radius) {
    const { width:w, height:h } = crop;
    const { data, width:stride } = image;
    const result = mask.slice();
    const light = p => (data[p*4] + 2*data[p*4+1] + data[p*4+2]) >> 2;
    function trace(i, p, step, delta, room, sideRoom) {
      if (room < 2 || mask[i + step]) return;
      const first = light(p + delta);
      if (first > 96 || first > light(p) + 34) return;
      // A narrow dark line may continue beyond the main silhouette. Only
      // follow it farther if both sides stay visibly lighter, up to 24 px.
      const probe = radius * (Math.abs(delta) === 1 ? stride : 1);
      let thin = sideRoom >= radius && first < 86 && Math.abs(light(p)-first) < 36;
      const end = Math.min(thin ? 3*radius : radius, room - 1);
      for (let n = 1; n <= end; n++) {
        const current = p + n * delta, next = current + delta;
        if (mask[i + n * step] || protect[current] || data[current*4+3] < 128) return;
        const value = light(current), outside = light(next);
        thin = thin && light(current-probe) > first+40 && light(current+probe) > first+40;
        if (n > radius && !thin) return;
        if (Math.abs(value - first) > 45) return;
        const softEdge = n < room - 1 && outside - value > 24 && light(next+delta) - outside > 18;
        if ((softEdge || (outside - value >= 32 && outside - first >= 42)) && data[next*4+3] >= 128) {
          for (let j = 1; j <= n; j++) result[i + j * step] = 255;
          return;
        }
      }
    }
    for (let y = 0, i = 0; y < h; y++) {
      let p = (crop.y + y) * stride + crop.x;
      for (let x = 0; x < w; x++, i++, p++) {
        if (!mask[i] || protect[p]) continue;
        if (!mask[i-1]) trace(i,p,-1,-1,x,Math.min(y,h-1-y));
        if (!mask[i+1]) trace(i,p,1,1,w-1-x,Math.min(y,h-1-y));
        if (!mask[i-w]) trace(i,p,-w,-stride,y,Math.min(x,w-1-x));
        if (!mask[i+w]) trace(i,p,w,stride,h-1-y,Math.min(x,w-1-x));
        // Short diagonals reach corner tips without crossing narrow gaps.
        if (!mask[i-w-1]) trace(i,p,-w-1,-stride-1,Math.min(4,x,y),0);
        if (!mask[i-w+1]) trace(i,p,-w+1,-stride+1,Math.min(4,w-1-x,y),0);
        if (!mask[i+w-1]) trace(i,p,w-1,stride-1,Math.min(4,x,h-1-y),0);
        if (!mask[i+w+1]) trace(i,p,w+1,stride+1,Math.min(4,w-1-x,h-1-y),0);
      }
    }
    return result;
  }

  // Store only the occupied rectangle of each object at one bit per pixel.
  // Repeated full-image clicks must not retain a full RGBA crop per object.
  function pack(mask, crop) {
    const {width:w, height:h} = crop;
    let left = w, right = 0, top = h, bottom = 0;
    for (let y = 0; y < h; y++) {
      const start = y*w;
      let x = 0, end = w;
      while (x < w && !mask[start+x]) x++;
      if (x === w) continue;
      while (!mask[start+end-1]) end--;
      left = Math.min(left,x);
      right = Math.max(right,end);
      top = Math.min(top,y);
      bottom = y+1;
    }
    if (!bottom) return null;
    const width = right-left, height = bottom-top;
    const bits = new Uint8Array(Math.ceil(width*height/8));
    for (let y = top, i = 0; y < bottom; y++) {
      for (let p = y*w+left; p < y*w+right; p++, i++) {
        if (mask[p]) bits[i >> 3] |= 1 << (i & 7);
      }
    }
    return {x:crop.x+left, y:crop.y+top, width, height, bits};
  }

  // Expand the union once, leaving previously committed edits untouched.
  function union(parts, base, radius) {
    let left = base.width, top = base.height, right = 0, bottom = 0;
    for (const part of parts) {
      left = Math.min(left,part.x);
      top = Math.min(top,part.y);
      right = Math.max(right,part.x+part.width);
      bottom = Math.max(bottom,part.y+part.height);
    }
    if (!bottom) return null;
    const x = Math.max(0,left-radius), y = Math.max(0,top-radius);
    const width = Math.min(base.width,right+radius)-x, height = Math.min(base.height,bottom+radius)-y;
    const mask = new Uint8Array(width*height);
    for (const part of parts) {
      for (let row = 0, i = 0; row < part.height; row++) {
        const start = (row+part.y-y)*width+part.x-x;
        for (let p = start; p < start+part.width; p++, i++) {
          if (part.bits[i >> 3] & (1 << (i & 7))) mask[p] = 255;
        }
      }
    }
    return {box:{x,y,width,height},mask:radius ? expand(mask,width,height,radius) : mask};
  }

  root.SmartMask = { gesture, expand, recoverOutline, pack, union };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SmartMask;
})(globalThis);
