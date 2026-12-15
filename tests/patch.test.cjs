const test = require('node:test');
const assert = require('node:assert/strict');
const { prepare, selection, place, changeWeights, resizeGenerated, registration, matchGrain } = require('../js/patch.js');
const { compose } = require('../js/composite.js');

function fixture(width, height) {
  const edit = new Uint8Array(width * height), protect = edit.slice();
  const base = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  return { base, edit, protect };
}

function pixel(image, index) {
  return Array.from(image.data.subarray(index * 4, index * 4 + 4));
}

test('optional difference filter keeps strong edits and attenuates mild changes without crossing protection', () => {
  const {base,edit,protect} = fixture(24, 10);
  edit.fill(255);
  protect[20] = 255;
  const candidate = fixture(24,10).base;
  for (let i=0;i<edit.length;i++) {
    const x = i % 24;
    base.data.set([20,30,40,255],4*i);
    candidate.data.set([x<8 ? 29 : x<16 ? 62 : 200,30,40,255],4*i);
  }
  const weights = changeWeights(base,candidate,{x:2,y:0,width:21,height:10});
  assert.equal(weights[4],0);
  assert.ok(weights[11]>0 && weights[11]<255);
  assert.equal(weights[18],255);
  assert.equal(weights[23],0);
  const result = compose(base,candidate,edit,protect,{changeWeights:weights});
  assert.deepEqual(pixel(result,4),pixel(base,4));
  assert.deepEqual(pixel(result,18),pixel(candidate,18));
  assert.deepEqual(pixel(result,20),pixel(base,20));
  assert.equal(result.outside,0);
  assert.throws(()=>compose(base,candidate,edit,protect,{changeWeights:weights.slice(1)}));
});

test('move repair includes the surroundings of a tall object without broadening the edit mask', () => {
  const {base,edit,protect}=fixture(1600,1000);
  for (let y=40;y<740;y++) edit.fill(255,y*1600+745,y*1600+905);
  protect[200*1600+766]=255;
  const normal=prepare(base,edit,protect);
  const repair=prepare(base,edit,protect,{repair:true});
  assert.ok(repair.box.width>normal.box.width);
  assert.equal(repair.box.width,repair.box.height);
  assert.equal(repair.mask.data.filter((v,i)=>i%4===0 && v).length,160*700-1);
});

test('small images stay intact, transparent RGBA survives, and references are opaque binary masks', () => {
  const { base, edit, protect } = fixture(4, 3);
  base.data.set([1, 2, 3, 0, 50, 60, 80, 97]);
  edit.set([1, 255, 255, 0]);
  protect[2] = 1;
  const { box, image, mask } = prepare(base, edit, protect);
  assert.deepEqual(box, { x: 0, y: 0, width: 4, height: 3 });
  assert.deepEqual(image, base);
  assert.notEqual(image.data.buffer, base.data.buffer);
  assert.deepEqual(pixel(mask, 0), [255, 255, 255, 255]);
  assert.deepEqual(pixel(mask, 1), [255, 255, 255, 255]);
  assert.deepEqual(pixel(mask, 2), [0, 0, 0, 255]);
  assert.deepEqual(pixel(mask, 3), [0, 0, 0, 255]);
  assert.deepEqual([...selection(edit, protect, base.width, box)], [255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  image.data.fill(0);
  assert.deepEqual(pixel(base, 0), [1, 2, 3, 0]);
});

test('crop fits disconnected edits, ignores protected outliers and preserves row offsets', () => {
  const { base, edit, protect } = fixture(1024, 768);
  const a = 220 * base.width + 300, b = 419 * base.width + 599;
  edit[0] = protect[0] = 255;
  edit[a] = edit[b] = 255;
  edit[a + 1] = protect[a + 1] = 255;
  base.data.set([99, 88, 77, 0], a * 4);
  base.data.set([202, 51, 180, 114], b * 4);
  const { box, image, mask } = prepare(base, edit, protect);
  assert.deepEqual(box, { x: 225, y: 128, width: 450, height: 384 });
  const first = 92 * 450 + 75, last = 291 * 450 + 374;
  const cropped = selection(edit, protect, base.width, box);
  assert.equal(cropped.length, 450 * 384);
  assert.equal(cropped.filter(Boolean).length, 2);
  for (const i of [first, last]) {
    assert.equal(cropped[i], 255);
    assert.deepEqual(pixel(mask, i), [255, 255, 255, 255]);
  }
  assert.deepEqual(pixel(mask, first + 1), [0, 0, 0, 255]);
  assert.deepEqual(pixel(image, first), pixel(base, a));
  assert.deepEqual(pixel(image, last), pixel(base, b));
  const restored = place(base, image, box);
  assert.deepEqual(restored, base);
  assert.notEqual(restored.data.buffer, base.data.buffer);
});

test('compact subjects get more surrounding surface without expanding the white edit area', () => {
  const { base, edit, protect } = fixture(1600, 1000);
  for (let y = 650; y < 810; y++) edit.fill(255, y * 1600 + 150, y * 1600 + 262);
  protect[752 * 1600 + 196] = 255;
  base.data.set([13, 89, 123, 255], (710 * 1600 + 60) * 4);
  const { box, image, mask } = prepare(base, edit, protect);
  assert.deepEqual(box, { x: 14, y: 538, width: 384, height: 384 });
  const reference = (710 - box.y) * box.width + (60 - box.x);
  assert.deepEqual(pixel(image, reference), [13, 89, 123, 255]);
  assert.deepEqual(pixel(mask, reference), [0, 0, 0, 255]);
  assert.deepEqual(pixel(mask, (752 - box.y) * box.width + (196 - box.x)), [0, 0, 0, 255]);
  assert.equal(mask.data.filter((v, i) => i % 4 === 0 && v).length, 112 * 160 - 1);
});

test('tiny edge selections retain context, and thin selections expand the short dimension', () => {
  const { base, edit, protect } = fixture(1200, 900);
  edit[edit.length - 1] = 255;
  assert.deepEqual(prepare(base, edit, protect).box, { x: 944, y: 644, width: 256, height: 256 });
  edit.fill(0);
  edit.fill(255, 0, 700);
  assert.deepEqual(prepare(base, edit, protect).box, { x: 0, y: 0, width: 1050, height: 525 });
  edit.fill(0);
  for (let y = 0; y < 800; y++) edit[y * base.width + 1000] = 255;
  assert.deepEqual(prepare(base, edit, protect).box, { x: 750, y: 0, width: 450, height: 900 });
  const thin = fixture(1100, 30);
  thin.edit.fill(255);
  const crop = prepare(thin.base, thin.edit, thin.protect);
  assert.deepEqual(crop.box, { x: 0, y: 0, width: 1100, height: 30 });
});

test('place honors coverage, including valid transparent pixels and missing transformed data', () => {
  const { base } = fixture(6, 4);
  const { base: patch } = fixture(3, 2);
  base.data.fill(222);
  patch.data.fill(44);
  patch.data.set([22, 33, 44, 0], 0);
  const box = { x: 2, y: 1, width: 3, height: 2 };
  const coverage = Uint8Array.of(255, 0, 255, 0, 255, 0);
  const result = place(base, patch, box, coverage);
  for (let i = 0; i < 24; i++) {
    const expected = i === 8 ? pixel(patch, 0) : [10, 15].includes(i) ? pixel(patch, 1) : pixel(base, i);
    assert.deepEqual(pixel(result, i), expected);
  }
  assert.ok(base.data.every(v => v === 222));
  assert.deepEqual(pixel(patch, 0), [22, 33, 44, 0]);
});

test('placed candidate still passes through full-resolution protection and change checks', () => {
  const { base, edit, protect } = fixture(600, 420);
  base.data.fill(168);
  const start = 300 * base.width + 341;
  edit.fill(255, start, start + 3);
  protect[start + 1] = 255;
  const { box, image } = prepare(base, edit, protect);
  image.data.fill(34);
  const candidate = place(base, image, box);
  const result = compose(base, candidate, edit, protect);
  assert.equal(result.selected, 2);
  assert.equal(result.changed, 2);
  assert.equal(result.outside, 0);
  assert.deepEqual(pixel(result, start), [34, 34, 34, 34]);
  assert.deepEqual(pixel(result, start + 1), pixel(base, start + 1));
  assert.deepEqual(pixel(result, start + 3), pixel(base, start + 3));
});

test('empty selections, fully protected selections and inconsistent dimensions are rejected', () => {
  const { base, edit, protect } = fixture(3, 2);
  const box = { x: 0, y: 0, width: 3, height: 2 };
  assert.throws(() => prepare(base, edit, protect), /修改区域/);
  edit.fill(255);
  protect.fill(1);
  assert.throws(() => prepare(base, edit, protect), /保护/);
  assert.throws(() => prepare(base, edit.subarray(1), protect), TypeError);
  assert.throws(() => selection(edit, protect, 4, box), TypeError);
  assert.throws(() => selection(edit, protect, 3, { ...box, y: 1 }), RangeError);
  assert.throws(() => place(base, base, { ...box, x: -1 }), RangeError);
  assert.throws(() => place(base, base, { ...box, width: 2 }), RangeError);
  assert.throws(() => place(base, base, box, new Uint8Array(3)), TypeError);
  assert.throws(() => place(base, { ...base, data: new Uint8Array(12) }, box), TypeError);
});

test('resize only preserves extra AI detail when the unaffected reference supports it', () => {
  const w = 40, h = 32;
  const { edit } = fixture(w,h);
  const returned = fixture(2*w,2*h).base;
  const textured = delta => {
    const image = fixture(w,h).base;
    for (let i = 0; i < w*h; i++) {
      const value = 120 + (i % 2 ? delta : -delta);
      image.data.set([value, value, value, 255], 4*i);
    }
    return image;
  };
  const source = textured(8), smooth = textured(2), grain = textured(7);
  const resize = (img,width,height,quality) => {
    assert.equal(img,returned);
    assert.equal(width,w);
    assert.equal(height,h);
    return quality === 'low' ? grain : smooth;
  };
  assert.equal(resizeGenerated(source,returned,edit,resize),grain);
  assert.equal(resizeGenerated(smooth,returned,edit,resize),smooth);
  assert.equal(resizeGenerated(textured(4),returned,edit,resize),smooth);
  edit.fill(255);
  assert.equal(resizeGenerated(source,returned,edit,resize),smooth);
  edit.fill(0);
  for (let i=3;i<source.data.length;i+=4) source.data[i]=0;
  assert.equal(resizeGenerated(source,returned,edit,resize),smooth);
});

test('move grain matching is deterministic and limited to covered, opaque, editable pixels', () => {
  const {base,edit} = fixture(40,32);
  const patch = fixture(40,32).base;
  const coverage = new Uint8Array(edit.length).fill(255);
  for (let i=0;i<edit.length;i++) {
    const v = 120 + (i%2 ? 8 : -8);
    base.data.set([v,v,v,255],i*4);
    patch.data.set([110,120,130,255],i*4);
  }
  edit.fill(255,320,640);
  edit[324]=128;
  coverage[325]=0;
  patch.data[326*4+3]=120;
  const result=matchGrain(base,patch,edit,coverage);
  assert.deepEqual(result,matchGrain(base,patch,edit,coverage));
  assert.equal(matchGrain(patch,patch,edit,coverage),patch);
  let changes=0;
  for (let i=0;i<edit.length;i++) {
    const [r,g,b,a] = pixel(result,i);
    if (edit[i]!==255 || !coverage[i] || i===326) assert.deepEqual(pixel(result,i),pixel(patch,i));
    else {
      assert.deepEqual([g-r,b-g,a],[10,10,255]);
      if (r!==110) changes++;
    }
  }
  assert.ok(changes>250);
});

test('only subpixel registration jitter across the entire patch can be rounded', () => {
  const box = {width:384,height:384};
  const t = {ok:true,dx:2.1,dy:-1.1,scale:.99943,angle:.0244};
  assert.deepEqual(registration(t,box),{ok:true,dx:2,dy:-1,scale:1,angle:0});
  for (const change of [{ok:false},{angle:.22},{dx:2.49},{scale:1.01}]) {
    const precise = {...t,...change};
    assert.equal(registration(precise,box),precise);
  }
  assert.equal(registration(t,{width:1600,height:1000}),t);
  assert.equal(registration(null,box),null);
});
