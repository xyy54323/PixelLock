const test = require('node:test');
const assert = require('node:assert/strict');
const { compose, inspect } = require('../js/composite.js');

function solid(width, height, rgba) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data };
}

const mask = (...values) => Uint8Array.from(values);
const pixel = (image, p) => [...image.data.subarray(p * 4, p * 4 + 4)];

test('edit, protection and transformed coverage have distinct semantics', () => {
  const base = solid(6, 1, [0, 0, 0, 255]);
  const candidate = solid(6, 1, [255, 255, 255, 255]);
  const edit = mask(0, 255, 255, 128, 255, 255);
  const protect = mask(0, 1, 0, 0, 0, 0);
  const coverage = mask(255, 255, 0, 255, 64, 255);
  const inputs = [base.data, candidate.data, edit, protect, coverage];
  const before = inputs.map(a => a.slice());
  const result = compose(base, candidate, edit, protect, { coverage });
  assert.deepEqual(inputs, before);
  assert.notEqual(result.data.buffer, base.data.buffer);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => pixel(result, i)[0]), [0, 0, 0, 128, 64, 255]);
  assert.deepEqual([result.changed, result.outside, result.selected], [3, 0, 4]);
  const invisible = compose(base, candidate, edit, protect, { opacity: 0 });
  assert.equal(invisible.selected, 4);
  assert.equal(invisible.changed, 0);
  assert.deepEqual(invisible.data, base.data);
});

test('hidden RGB never leaks into translucent blends, full replacements copy all bytes', () => {
  const base = solid(3, 1, [255, 0, 0, 255]);
  const target = solid(3, 1, [0, 0, 255, 0]);
  base.data[7] = 0;
  target.data[7] = 128;
  target.data[11] = 85;
  const edit = mask(255, 255, 255), protect = new Uint8Array(3);
  const half = compose(base, target, edit, protect, { opacity: 0.5 });
  assert.deepEqual(pixel(half, 0), [255, 0, 0, 128]);
  assert.deepEqual(pixel(half, 1), [0, 0, 255, 64]);
  assert.deepEqual(pixel(half, 2), [191, 0, 64, 170]);
  const full = compose(base, target, edit, protect, { feather: 100 });
  assert.deepEqual(full.data, target.data);
});

test('inspection flags out-of-mask and protected changes, including invisible channels', () => {
  const base = solid(4, 1, [30, 60, 90, 0]);
  const result = solid(4, 1, [30, 60, 90, 0]);
  result.data[0]++;
  result.data[7]++;
  result.data[10]++;
  assert.deepEqual(inspect(base, result, mask(0, 255, 255, 255), mask(0, 128, 0, 0)), {
    selected: 2, changed: 3, outside: 2
  });
});

test('feathering stays within a small off-center selection and honors holes', () => {
  const w = 20, h = 18;
  const base = solid(w, h, [0, 0, 0, 255]);
  const candidate = solid(w, h, [255, 255, 255, 255]);
  const edit = new Uint8Array(w * h), protect = edit.slice();
  const coverage = new Uint8Array(edit.length).fill(255);
  for (let y = 3; y < 15; y++) edit.fill(255, y * w + 6, y * w + 19);
  protect[8 * w + 11] = 1;
  coverage[6 * w + 16] = 0;
  const result = compose(base, candidate, edit, protect, { feather: 2, coverage });
  const along = (x, y) => pixel(result, y * w + x)[0];
  assert.deepEqual([5, 6, 7, 8].map(x => along(x, 8)), [0, 40, 215, 255]);
  assert.equal(along(11, 8), 0);
  assert.equal(along(11, 9), 40);
  assert.equal(along(16, 6), 0);
  assert.equal(along(15, 6), 40);
  assert.equal(result.outside, 0);
});

test('Euclidean feather matches a brute-force reference on irregular and narrow images', () => {
  let seed = 788;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (const [w, h] of [[1, 11], [23, 1], [8, 9], [7, 4], [4, 12]]) {
    const base = solid(w, h, [0, 0, 0, 255]);
    const target = solid(w, h, [255, 255, 255, 255]);
    const edit = Uint8Array.from({ length: w * h }, () => rand() < 0.15 ? 0 : 255);
    const protect = new Uint8Array(w * h);
    protect[Math.floor(edit.length / 2)] = 255;
    const forbidden = [...edit.keys()].filter(i => !edit[i] || protect[i]);
    for (const feather of [0.1, 0.6, 1, 2.5, 5, 60]) {
      const result = compose(base, target, edit, protect, { feather });
      for (const i of edit.keys()) {
        const distance = Math.min(...forbidden.map(j => Math.hypot(
          i % w - j % w, Math.floor(i / w) - Math.floor(j / w)
        )));
        const t = Math.min(1, Math.max(0, (distance - 0.5) / feather));
        const expected = Math.round(t * t * (3 - 2 * t) * 255);
        assert.equal(result.data[4 * i], expected, [w, h, i, feather].join(', '));
      }
    }
  }
});

test('empty masks and identical images introduce no changes', () => {
  const base = solid(3, 4, [13, 41, 61, 79]);
  const other = solid(3, 4, [123, 255, 0, 255]);
  const empty = new Uint8Array(12);
  const result = compose(base, other, empty, empty, { feather: 1.5 });
  assert.equal(result.selected, 0);
  assert.equal(result.changed, 0);
  const mask = new Uint8Array(12).fill(153);
  mask[7] = 0;
  assert.deepEqual(compose(base, base, mask, empty, { feather: 3.5 }).data, base.data);
});

test('invalid dimensions, masks and options fail before compositing', () => {
  const base = solid(2, 1, [0, 0, 0, 255]);
  const edit = mask(255, 255), protect = mask(0, 0);
  assert.throws(() => inspect(base, { ...base, width: 1, height: 2 }, edit, protect), TypeError);
  assert.throws(() => compose(base, base, edit, mask(0)), TypeError);
  assert.throws(() => compose(base, base, edit, protect, { coverage: mask(255) }), TypeError);
  for (const options of [{ opacity: NaN }, { opacity: 2 }, { feather: -1 }]) {
    assert.throws(() => compose(base, base, edit, protect, options), RangeError);
  }
});
