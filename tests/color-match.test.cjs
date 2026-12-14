const test = require('node:test');
const assert = require('node:assert/strict');
const { matchColor, selection: cropSelection } = require('../js/patch.js');

const width = 240, height = 192;
const index = (x, y) => y * width + x;

function scene() {
  const image = () => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
  const source = image(), patch = image(), water = image();
  const selection = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = index(x,y), i = 4 * p;
    const wave = (y % 6 === 0 ? 12 : 0) + Math.floor(x / 20) - Math.floor(y / 12);
    const rgb = [78 + wave, 144 + wave, 160 + wave];
    water.data.set([...rgb,255],i);
    patch.data.set([rgb[0] - 14, rgb[1] + 4, rgb[2] + 8, 255],i);
    if (x >= 80 && x < 160 && y >= 56 && y < 136) selection[p] = 255;
    const sail = y >= 66 && y <= 120 && Math.abs(x - 120) <= (y - 66) / 2;
    source.data.set(sail ? [250,201,70,255] : [...rgb,255],i);
  }
  return { source, patch, water, selection };
}

test('remove a cyan cast from reconstructed water without copying back the sail or smoothing ripples', () => {
  const { source, patch, water, selection } = scene();
  const original = source.data.slice(), generated = patch.data.slice(), mask = selection.slice();
  const result = matchColor(source,patch,selection);
  assert.deepEqual([result.width,result.height],[width,height]);
  assert.deepEqual(source.data,original);
  assert.deepEqual(patch.data,generated);
  assert.deepEqual(selection,mask);
  let error = 0, count = 0;
  for (let p = 0; p < mask.length; p++) {
    const i = 4 * p;
    assert.equal(result.data[i+3],generated[i+3]);
    for (let c = i; c < i + 3; c++) {
      if (!mask[p]) assert.equal(result.data[c],generated[c]);
      else {
        error += Math.abs(result.data[c] - water.data[c]);
        count++;
      }
    }
  }
  assert.ok(error / count < 4, 'mean channel error should fall by more than half');
  const crest = 4 * index(120,96);
  assert.ok(Math.abs(result.data[crest] - water.data[crest]) < 8, 'the sail must stay removed');
  assert.ok(result.data[crest] - result.data[crest + 4*width] >= 9, 'preserve the generated wave');
});

test('leave intentional foreground color and uncovered pixels intact', () => {
  const { source, patch, selection } = scene();
  const coverage = new Uint8Array(selection.length).fill(255);
  const hole = index(96,92);
  coverage[hole] = 0;
  for (let y = 78; y < 112; y++) for (let x = 104; x < 136; x++) {
    patch.data.set([237,34,81,255], 4 * index(x,y));
  }
  const before = patch.data.slice(), valid = coverage.slice();
  const result = matchColor(source,patch,selection,coverage);
  assert.deepEqual(coverage,valid);
  for (const p of [hole,index(120,96)]) {
    assert.deepEqual(result.data.slice(4*p,4*p+4),before.slice(4*p,4*p+4));
  }
});

test('skip correction without sufficient opaque, covered samples outside the edit', () => {
  const { source, patch, selection } = scene();
  const before = patch.data.slice();
  const unchanged = (mask,coverage) => assert.deepEqual(matchColor(source,patch,mask,coverage).data,before);
  unchanged(new Uint8Array(selection.length));
  unchanged(new Uint8Array(selection.length).fill(255));
  unchanged(selection,selection.slice());
  const sparse = selection.slice();
  sparse[index(79,92)] = 255;
  unchanged(selection,sparse);
  for (let p = 0; p < selection.length; p++) if (!selection[p]) source.data[4*p+3] = 0;
  unchanged(selection);
});

test('opposite casts in two parts of the frame are corrected independently', () => {
  const { source, patch, water, selection } = scene();
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
    const i=4*index(x,y);
    const value=80+Math.floor(y*.6);
    patch.data.set([value,136,173,255],i);
    water.data.set([value+Math.round((y-96)/4),132,179,255],i);
    if (!selection[i/4]) source.data.set(water.data.subarray(i,i+4),i);
  }
  const output = matchColor(source,patch,selection);
  for (const y of [63,129]) {
    const i=4*index(119,y);
    assert.ok(Math.abs(output.data[i]-water.data[i])<=4);
    assert.equal(output.data[i+1],132);
    assert.equal(output.data[i+2],179);
  }
});

test('protected details can neither supply a cast nor receive one', () => {
  const { source, patch, selection } = scene();
  const protect = new Uint8Array(selection.length);
  const box = {x:0,y:0,width,height};
  for (let p=0; p<protect.length; p++) if (!selection[p]) protect[p]=255;
  const region=cropSelection(selection,protect,width,box,true);
  assert.equal(region[0],128);
  assert.deepEqual(matchColor(source,patch,region).data,patch.data);
  const hole=index(120,95);
  selection[hole]=128;
  const result=matchColor(source,patch,selection);
  assert.deepEqual(result.data.slice(4*hole,4*hole+4),patch.data.slice(4*hole,4*hole+4));
  assert.notEqual(result.data[4*hole+4],patch.data[4*hole+4]);
  assert.throws(()=>matchColor(source,patch,region.subarray(1)),RangeError);
});
