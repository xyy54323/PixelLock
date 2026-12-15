const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, transform, gap, changed } = require('../js/move-raster.js');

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
  const background = gap(source);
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

test('a pending move exposes a clean transparent hole without copying adjacent objects', () => {
  const base=image(7,4,(x,y)=>[25*x,30*y,255,255]);
  const edit=new Uint8Array(28);
  edit[9]=edit[10]=edit[16]=255;
  const source=cut(base,edit), preview=gap(source);
  assert.equal(preview.mask,source.mask);
  assert.ok(preview.data.every(v=>v===0));
  assert.deepEqual(bytes(source,0,0),[50,30,255,255]);
});

test('source repair needs visible changes inside the exposed selection, not just the destination', () => {
  const base=image(8,8,()=>[66,53,12,255]);
  const edit=new Uint8Array(64), origin=edit.slice();
  edit[12]=edit[13]=origin[12]=origin[11]=255;
  const result=structuredClone(base);
  assert.equal(changed(base,result,edit,origin),false);
  result.data[11*4]=211;
  result.data[13*4]=211;
  assert.equal(changed(base,result,edit,origin),false);
  result.data.set([0,0,0,0],4*12);
  assert.equal(changed(base,result,edit,origin),false);
  result.data.set([5,46,76,255],4*12);
  assert.equal(changed(base,result,edit,origin),true);
});

test('cropped repair uses valid samples and checks the surroundings for a fully covered source', () => {
  const base=image(8,8,()=>[66,53,12,255]);
  const patch=image(2,2,()=>[66,53,12,255]);
  const edit=new Uint8Array(64), origin=edit.slice(), light=edit.slice();
  const coverage=Uint8Array.of(255,0,255,255);
  const options={box:{x:4,y:2},coverage,light};
  edit[21]=origin[21]=255;
  patch.data[4]=200;
  assert.equal(changed(base,patch,edit,origin,options),false);
  coverage[1]=255;
  assert.equal(changed(base,patch,edit,origin,options),true);
  origin[21]=0;
  light[29]=255;
  assert.equal(changed(base,patch,edit,origin,options),false);
  patch.data[12]=150;
  assert.equal(changed(base,patch,edit,origin,options),true);
});
