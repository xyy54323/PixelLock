const test = require('node:test');
const assert = require('node:assert/strict');
const MaskHistory = require('../js/masks.js');
const { gesture, expand, recoverOutline, pack, union } = require('../js/smart-mask.js');

const path = (...coordinates) => coordinates.map(([x, y]) => ({ x, y }));

test('click tolerance is measured on screen and prompts keep image coordinates', () => {
  const input = path([15.1, 20.25], [15.1, 20.25], [19.1, 23.25]);
  assert.deepEqual(gesture(input, .5), { kind:'point', box:null, points:[input[0]] });
  for (const mode of ['lasso','stroke']) {
    assert.deepEqual(gesture(input,.5,mode), {kind:'point',box:null,points:[input[0]]});
  }
  assert.throws(() => gesture(input,1,'unknown'), RangeError);
  assert.equal(gesture(input, 2).kind, 'stroke');
  assert.deepEqual(gesture(input.slice(0, 1), 10).points, [input[0]]);
  assert.throws(() => gesture([]), RangeError);
  assert.throws(() => gesture(input, 0), RangeError);
  assert.throws(() => gesture(path([0, 0], [3, NaN])), RangeError);
});

test('rough loops close in both directions, with integer bounds and one interior prompt', () => {
  const loop = path([2.2, 3.5], [2.2, 73.5], [98.8, 73.5], [98.8, 3.5], [12.2, 3.5]);
  const expected = {
    kind:'lasso', box:{ x:2, y:3, width:97, height:71 }, points:[{ x:50.5, y:38.5 }]
  };
  assert.deepEqual(gesture(loop), expected);
  assert.deepEqual(gesture(loop.slice().reverse()), expected);
  assert.equal(gesture(loop.slice(0, 4)).kind, 'stroke');
  const concave = path([0,0],[100,0],[100,100],[80,100],[80,20],[20,20],[20,100],[0,100],[0,0]);
  const { kind, points:[{ x, y }] } = gesture(concave);
  assert.equal(kind, 'lasso');
  assert.ok(x > 0 && y > 0 && x < 100 && y < 100 && (x < 20 || x > 80 || y < 20));
});

test('lasso closes an open outline while stroke stays on the drawn path even for a closed loop', () => {
  const open = path([12,8],[92,8],[92,68],[12,68]);
  const closed = [...open,open[0]];
  const expected = {kind:'lasso',box:{x:12,y:8,width:80,height:60},points:[{x:52,y:38}]};
  assert.deepEqual(gesture(open,1,'lasso'),expected);
  assert.deepEqual(gesture(open.slice().reverse(),1,'lasso'),expected);
  assert.deepEqual(gesture(closed,1,'lasso'),expected);
  const stroke = gesture(closed,1,'stroke');
  assert.equal(stroke.kind,'stroke');
  assert.equal(stroke.box,null);
  assert.ok(stroke.points.length > 1 && stroke.points.length <= 8);
  assert.ok(stroke.points.every(({x,y}) => x===12 || x===92 || y===8 || y===68));
});

test('a degenerate lasso requests a new gesture instead of selecting the background', () => {
  for (const input of [
    path([0,0],[400,0]), path([10,10],[300,300],[10,10]),
    path([10,10],[300,300],[250,251],[10,10]), path([0,0],[4,0],[4,8],[0,8])
  ]) {
    assert.throws(() => gesture(input,1,'lasso'), /画一个圈.*线条/);
    assert.equal(gesture(input,1,'stroke').kind,'stroke');
  }
});

test('strokes use equal path distances, ignore pauses, and stay within the prompt limit', () => {
  const simple = path([10,10],[50,10],[50,50]);
  const paused = path([10,10],[11,10],[49,10],[50,10],[50,10],[50,10],[50,12],[50,50]);
  const stroke = gesture(simple);
  assert.deepEqual(stroke, { kind:'stroke', box:null, points:path([10,10],[30,10],[50,10],[50,30],[50,50]) });
  assert.deepEqual(gesture(paused), stroke);
  const backtrack = gesture(path([0,0],[8,0],[0,0]));
  assert.deepEqual(backtrack, { kind:'stroke', box:null, points:path([0,0],[8,0]) });
  const long = gesture(path([0,0],[700,0]));
  assert.equal(long.points.length, 8);
  assert.deepEqual(long.points.map(p => p.x), [0,100,200,300,400,500,600,700]);
});

test('smart objects keep their original positions, overlap once and expand together', () => {
  const base = {width:20,height:12};
  const first = {x:0,y:1,width:12,height:10};
  const second = {x:5,y:3,width:15,height:9};
  const input = (crop,indices) => {
    const mask = new Uint8Array(crop.width*crop.height);
    for (const p of indices) mask[p] = 255;
    return pack(mask,crop);
  };
  const a = input(first,[0,4,9,17,29,41,53,65,77,89,101]);
  const b = input(second,[0,7,16,64,111,134]);
  assert.equal(a.bits.length,Math.ceil(10*9/8));
  assert.equal(input(first,[]),null);
  assert.equal(union([],base,0),null);
  const expected = new Uint8Array(240);
  for (const i of [20,24,29,45,65,85,105,125,145,165,185,72,86,149,211,239]) expected[i]=255;
  for (const radius of [0,1,6,24]) {
    const combined = union([a,b,a],base,radius);
    const edit = new Uint8Array(240), protect = new Uint8Array(240);
    const history = new MaskHistory(20,12,edit,protect);
    history.begin();
    history.applyMask(combined.mask,combined.box);
    history.commit();
    assert.deepEqual(edit,expand(expected,20,12,radius));
  }
});

test('dark edge repair follows the source contour without filling the surrounding light gap', () => {
  const width = 20, height = 4;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const line = [211,210,40,45,44,220,212,39,42,46,221,215];
  const crop = {x:3,y:1,width:line.length,height:1};
  for (const [i,v] of line.entries()) {
    const p = (width+crop.x+i)*4;
    data.fill(v,p,p+3);
  }
  const protect = new Uint8Array(width*height);
  const seed = new Uint8Array(crop.width);
  seed[4] = seed[7] = 255;
  const recover = () => [...recoverOutline(seed,{width,height,data},crop,protect,6)].flatMap((v,i) => v ? [i] : []);
  assert.deepEqual(recover(), [2,3,4,7,8,9]);
  protect[width+crop.x+3] = 255;
  data[(width+crop.x+8)*4+3] = 0;
  assert.deepEqual(recover(), [4,7]);
  assert.equal(seed[2],0);
});

test('edge repair does not spread into uniform dark backgrounds or jump to detached lines', () => {
  const width = 30, height = 24;
  const image = {width,height,data:new Uint8ClampedArray(width*height*4).fill(38)};
  for (let i=3; i<image.data.length; i+=4) image.data[i]=255;
  const mask = new Uint8Array(width*height);
  const p = width*12+12;
  mask[p]=255;
  const recover = () => recoverOutline(mask,image,{x:0,y:0,width,height},new Uint8Array(mask.length),6);
  assert.deepEqual(recover(),mask);
  image.data.fill(255);
  for (let x=0; x<13; x++) {
    if (x === 10) continue;
    image.data.fill(32,4*(p+x),4*(p+x)+3);
  }
  const repaired = recover();
  assert.equal(repaired[p+9],255);
  assert.equal(repaired[p+10],0);
  assert.equal(repaired[p+11],0);
});

test('round expansion matches the nearest selected pixel even at crop edges and gaps', () => {
  for (const [w, h] of [[1,1], [1,40], [16,1], [61,51]]) {
    const mask = new Uint8Array(w * h);
    const seeds = [0, Math.floor(mask.length / 3), Math.floor(mask.length / 2), mask.length - 1];
    for (const index of seeds) mask[index] = 255;
    const original = mask.slice();
    for (const radius of [0,1,2,3,5,13,24]) {
      const expected = mask.map((_, i) => seeds.some(s => (s % w - i % w) ** 2 +
        (Math.floor(s / w) - Math.floor(i / w)) ** 2 <= radius * radius) ? 255 : 0);
      const result = expand(mask, w, h, radius);
      assert.deepEqual(result, expected);
      assert.notEqual(result.buffer, mask.buffer);
      assert.deepEqual(mask, original);
    }
    assert.deepEqual(expand(new Uint8Array(mask.length), w, h, 24), new Uint8Array(mask.length));
  }
  assert.throws(() => expand(new Uint8Array(8), 2, 5, 3), RangeError);
  for (const radius of [-1, .5, 25]) assert.throws(() => expand(new Uint8Array(1), 1, 1, radius), RangeError);
});

test('added, subtracted or replaced regions never touch protection or the edits it conceals', () => {
  const width = 131, height = 93;
  const box = { x:55, y:48, width:76, height:45 };
  const mask = Uint8Array.from({ length:box.width * box.height }, (_, i) => i % 4 ? 255 : 0);
  for (const mode of ['add','subtract','replace']) {
    const edit = Uint8Array.from({ length:width * height }, (_, i) => i % 256);
    const protect = edit.map((_, i) => i % 9 ? 0 : 127);
    const original = edit.slice(), saved = protect.slice();
    const history = new MaskHistory(width, height, edit, protect);
    const expected = edit.map((value, i) => {
      if (protect[i]) return value;
      const x = i % width - box.x, y = Math.floor(i / width) - box.y;
      if (x >= 0 && y >= 0 && mask[y * box.width + x]) return mode === 'subtract' ? 0 : 255;
      return mode === 'replace' ? 0 : value;
    });
    history.begin();
    history.applyMask(mask, box, mode);
    assert.equal(history.commit(), true);
    assert.deepEqual(edit, expected);
    assert.deepEqual(protect, saved);
    assert.equal(history.undo(), true);
    assert.equal(history.canUndo, false);
    assert.deepEqual(edit, original);
    history.redo();
    assert.deepEqual(edit, expected);
    assert.deepEqual(protect, saved);
    history.begin();
    history.applyMask(mask, box, mode);
    assert.equal(history.commit(), false);
  }
});

test('invalid, empty and cancelled masks do not consume undo or redo', () => {
  const edit = new Uint8Array(16), protect = new Uint8Array(16);
  const box = { x:1, y:1, width:2, height:2 }, mask = new Uint8Array(4).fill(255);
  const history = new MaskHistory(4, 4, edit, protect);
  assert.throws(() => history.applyMask(mask, box));
  history.begin();
  history.applyMask(mask, box);
  assert.equal(history.commit(), true);
  history.undo();
  history.begin();
  assert.throws(() => history.applyMask(mask, box, 'erase'), RangeError);
  assert.throws(() => history.applyMask(mask, { ...box, x:3 }), RangeError);
  assert.throws(() => history.applyMask(mask.subarray(1), box), RangeError);
  assert.throws(() => history.applyMask(Uint8Array.of(255, 0, 0, 1), box), RangeError);
  history.applyMask(new Uint8Array(4), box);
  assert.equal(history.commit(), false);
  history.begin();
  history.applyMask(mask, box);
  history.cancel();
  assert.equal(history.canRedo, true);
  assert.ok(!edit.some(Boolean));
});
