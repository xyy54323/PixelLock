const test = require('node:test');
const assert = require('node:assert/strict');
const align = require('../js/alignment.js');

function image(width, height, pixel) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = pixel(x, y);
      data[i++] = v;
      data[i++] = v;
      data[i++] = v;
      data[i++] = 255;
    }
  }
  return { width, height, data };
}

function texture(w, h, seed = 12345) {
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const values = new Uint8ClampedArray(w * h).fill(127);
  for (let i = 0; i < w * h / 90; i++) {
    const left = Math.floor(w * rand()), top = Math.floor(h * rand());
    const size = 3 + Math.floor(rand() * 18), v = rand() * 220 + 10;
    for (let y = top; y < Math.min(h, top + size); y++) {
      values.fill(v, y * w + left, y * w + Math.min(w, left + size));
    }
  }
  return image(w, h, (x, y) => values[y * w + x]);
}

// Sample a source image at the requested candidate-to-base coordinates.
function transform(source, dx, dy, angle = 0, scale = 1) {
  const { width: w, height: h, data } = source;
  const a = scale * Math.cos(angle * Math.PI / 180);
  const b = scale * Math.sin(angle * Math.PI / 180);
  return image(w, h, (x, y) => {
    const u = x - (w - 1) / 2, v = y - (h - 1) / 2;
    const sx = Math.round(a * u - b * v + dx + (w - 1) / 2);
    const sy = Math.round(b * u + a * v + dy + (h - 1) / 2);
    return sx >= 0 && sx < w && sy >= 0 && sy < h ? data[4 * (sy * w + sx)] : 0;
  });
}

function near(actual, target, tolerance) {
  assert.ok(Math.abs(actual - target) <= tolerance, `${actual} should be near ${target}`);
}

test('exposes the same API to plain scripts and Node', () => {
  assert.equal(globalThis.ImageAlign, align);
});

test('recovers exact signed integer corrections, including identity', () => {
  const base = texture(229, 179);
  for (const [dx, dy] of [[0, 0], [-15, 9], [12, -6]]) {
    const result = align.estimate(base, transform(base, dx, dy));
    assert.equal(result.ok, true, result.reason);
    assert.deepEqual([result.dx, result.dy, result.angle, result.scale], [dx, dy, 0, 1]);
    assert.ok(result.confidence > 0 && result.confidence <= 1);
  }
});

test('uses the unmasked area even with inconsistent motion inside a large edit', () => {
  const w = 503, h = 329, base = texture(w, h);
  const edit = transform(base, 24, -19);
  const mask = new Uint8Array(w * h);
  for (let y = 40; y < h - 40; y++) {
    for (let x = 60; x < w - 60; x++) {
      const p = y * w + x;
      mask[p] = 1;
      edit.data.set(base.data.subarray(4 * p, 4 * p + 4), 4 * p);
    }
  }
  const result = align.estimate(base, edit, mask);
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.dx, 24);
  assert.equal(result.dy, -19);
});

test('rotation, scale and position refer to the original image center', () => {
  const base = texture(763, 521);
  const result = align.estimate(base, transform(base, -17, 13, 4.7, 0.946));
  assert.equal(result.ok, true, result.reason);
  near(result.dx, -17, 0.25);
  near(result.dy, 13, 0.25);
  near(result.angle, 4.7, 0.08);
  near(result.scale, 0.946, 0.002);
});

test('moderate exposure changes preserve the correction direction', () => {
  const base = texture(320, 240);
  const edit = transform(base, -11, 5);
  for (let i = 0; i < edit.data.length; i += 4) {
    const value = edit.data[i] * 0.75 + 30;
    edit.data[i] = edit.data[i + 1] = edit.data[i + 2] = value;
  }
  const result = align.estimate(base, edit);
  assert.equal(result.ok, true, result.reason);
  near(result.dx, -11, 0.1);
  near(result.dy, 5, 0.1);
});

test('low texture, repeated patterns, full masks and unrelated images fail safely', () => {
  const flat = image(180, 140, () => 130);
  const pattern = image(180, 140, (x, y) => (Math.floor(x / 8) + Math.floor(y / 8)) % 2 * 255);
  const base = texture(180, 140);
  for (const result of [
    align.estimate(flat, flat),
    align.estimate(pattern, transform(pattern, 5, 3)),
    align.estimate(base, base, new Uint8Array(180 * 140).fill(255)),
    align.estimate(texture(33, 29, 11), texture(33, 29, 95)),
    align.estimate(base, texture(180, 140, 98765))
  ]) {
    assert.equal(result.ok, false);
    assert.ok(result.reason);
    assert.deepEqual([result.dx, result.dy, result.angle, result.scale, result.confidence], [0, 0, 0, 1, 0]);
  }
});
