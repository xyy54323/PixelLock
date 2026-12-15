const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, transform, fill } = require('../js/move-raster.js');

function image(width, height, pixel) {
  const data = new Uint8ClampedArray(4*width*height);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i+=4) data.set(pixel(x,y),i);
  }
  return { width, height, data };
}

const bytes = (img,x,y) => {
  const p = 4*(y*img.width+x);
  return [...img.data.subarray(p,p+4)];
};

test('moving cuts only the allowed pixels, keeps hidden RGB and never mutates the inputs', () => {
  const base = image(8,5,(x,y) => [x,y,x+y,255-51*x]);
  const edit = new Uint8Array(40), protect = new Uint8Array(40);
  for (const p of [0,11,12,13,29,39]) edit[p] = 255;
  for (const p of [0,12,39]) protect[p] = 127;
  const original = structuredClone({ base,edit,protect });
  const source = cut(base,edit,protect);
  assert.deepEqual([source.x,source.y,source.width,source.height],[3,1,3,3]);
  assert.deepEqual([...source.mask],[1,0,1,0,0,0,0,0,1]);
  assert.deepEqual(bytes(source,1,0),[0,0,0,0]);
  assert.deepEqual(bytes(source,2,2),[5,3,8,0]);
  const moved = transform(source,{dx:-2,dy:1},8,5);
  assert.deepEqual(moved,{...source,x:1,y:2});
  assert.equal(moved.data,source.data);
  const background = fill(base,source);
  assert.deepEqual(background.mask,source.mask);
  assert.deepEqual(bytes(background,1,0),[0,0,0,0]);
  assert.deepEqual({base,edit,protect},original);
  assert.equal(cut(base,edit,edit),null);
  assert.throws(() => cut(base,edit.subarray(1)),RangeError);
});

test('canvas clipping does not wrap, and discarded edges come back on the next transform', () => {
  const src = image(3,2,(x,y) => [13+x,2+y,0,19*x]);
  const piece = cut(src,Uint8Array.of(255,0,0,0,255,255));
  const clipped = transform(piece,{dx:1},3,2);
  assert.deepEqual([clipped.x,clipped.y,clipped.width,clipped.height],[1,0,2,2]);
  assert.deepEqual([...clipped.mask],[1,0,0,1]);
  assert.deepEqual(bytes(clipped,0,0),[13,2,0,0]);
  assert.deepEqual(bytes(clipped,1,1),[14,3,0,19]);
  const corner = transform(piece,{dx:-2,dy:-1},3,2);
  assert.deepEqual([...corner.data],bytes(src,2,1));
  assert.equal(transform(piece,{dx:2,dy:-1},3,2),null);
  assert.equal(transform(piece,{dx:-3},3,2),null);
  assert.equal(transform(piece,{dx:50,angle:30},3,2),null);
  assert.deepEqual(transform(piece,{},3,2),piece);
  assert.throws(() => transform(piece,{scale:0},3,2),RangeError);
  assert.throws(() => transform(piece,{dx:NaN},3,2),RangeError);
});

test('a clockwise quarter turn uses the translated object center and keeps semi-transparent colors', () => {
  const base = image(12,9,(x,y) => [x,y,x+y,153]);
  const edit = new Uint8Array(108);
  for (const y of [3,4]) edit.fill(255,12*y+4,12*y+8);
  const piece = cut(base,edit);
  const turned = transform(piece,{angle:90,dx:2,dy:-1},12,9);
  assert.deepEqual([turned.x,turned.y,turned.width,turned.height],[7,1,2,4]);
  for (let y = 0; y < 4; y++) {
    assert.deepEqual(bytes(turned,0,y),[4+y,4,8+y,153]);
    assert.deepEqual(bytes(turned,1,y),[4+y,3,7+y,153]);
  }
});

test('sampling uses premultiplied alpha with no dark outline, protected bleed or hidden color leak', () => {
  const base = image(3,3,(x,y) => y === 1 ? [0,222,0,0] :
    x === 1 ? [2,255,255,255] : [250,91,33,255]);
  const piece = cut(base,new Uint8Array(9).fill(255));
  // The layer may be clipped by a protection mask after it has been cut.
  piece.mask[1] = piece.mask[7] = 0;
  const half = transform(piece,{dx:1.5},8,8);
  assert.deepEqual(bytes(half,1,0),[250,91,33,128]);
  const rotated = transform(piece,{dx:4,dy:4,angle:43,scale:1.6},12,12);
  let partial = 0;
  for (let i = 0; i < rotated.mask.length; i++) {
    const pixel = [...rotated.data.slice(i*4,i*4+4)];
    assert.equal(rotated.mask[i],Number(pixel[3] !== 0));
    if (!pixel[3]) continue;
    assert.deepEqual(pixel.slice(0,3),[250,91,33]);
    if (pixel[3] < 255) partial++;
  }
  assert.ok(partial > 6);
});

test('reduction averages high-frequency lines and enlargement keeps opaque edges', () => {
  const base = image(8,8,x => [x%2*240,108,80,255]);
  const piece = cut(base,new Uint8Array(64).fill(255));
  const reduced = transform(piece,{scale:.25},8,8);
  assert.deepEqual([reduced.width,reduced.height],[2,2]);
  for (const x of [0,1]) assert.deepEqual(bytes(reduced,x,0),[120,108,80,255]);
  const large = transform(piece,{dx:4,dy:4,scale:2},16,16);
  assert.equal(large.mask.reduce((sum,p) => sum+p,0),256);
  assert.ok(large.data.every((v,i) => i%4 !== 3 || v === 255));
});

test('background reconstruction preserves striped water and a smooth color gradient without reading the subject', () => {
  const base = image(160,120,(x,y) => [30+x,48+y,y%5 === 1 ? 88 : 160,255]);
  const edit = new Uint8Array(160*120);
  for (let y = 35; y < 80; y++) {
    const s = Math.floor((y-30)/3);
    edit.fill(255,160*y+66-s,160*y+66+s);
  }
  const clean = structuredClone(base);
  for (let p = 0; p < edit.length; p++) {
    if (edit[p]) base.data.set([255,0,0,255],4*p);
  }
  const before = structuredClone(base);
  const piece = cut(base,edit);
  const patch = fill(base,piece);
  assert.deepEqual(base,before);
  assert.deepEqual(patch,cut(clean,edit));
  assert.deepEqual(fill(base,piece),patch);
});

test('fill uses only real context at image edges, including tiny and fully transparent backgrounds', () => {
  for (const color of [[68,23,209,255],[28,78,66,42],[50,150,250,0]]) {
    const base = image(9,7,(x,y) => x !== 8 || y !== 6 ? [255,0,0,255] : color);
    const edit = new Uint8Array(63).fill(255);
    edit[62] = 0;
    const patch = fill(base,cut(base,edit));
    const expected = color[3] ? color : [0,0,0,0];
    for (let i = 0; i < edit.length; i++) {
      assert.deepEqual(bytes(patch,i%9,Math.floor(i/9)),edit[i] ? expected : [0,0,0,0]);
    }
    edit[62] = 255;
    const all = fill(base,cut(base,edit));
    assert.deepEqual(all.data,new Uint8ClampedArray(63*4));
    assert.ok(all.mask.every(value => value === 1));
  }
});
