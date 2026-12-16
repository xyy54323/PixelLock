const test = require('node:test');
const assert = require('node:assert/strict');
const MaskHistory = require('../js/masks.js');
const SketchBoard = require('../js/board.js');

function fixture(width = 8, height = 5) {
  const base = { width, height };
  const edit = new Uint8Array(width * height).fill(255), protect = new Uint8Array(edit.length);
  const history = new MaskHistory(width, height, edit, protect);
  const board = new SketchBoard({ base, edit, protect, history });
  const box = { x: 0, y: 0, width, height };
  const guide = { width, height, data: new Uint8ClampedArray(edit.length * 4).fill(255) };
  function stroke(...args) {
    board.begin();
    board.line(...args);
    return board.commit();
  }
  return { base, board, edit, protect, history, box, guide, stroke };
}

const rgba = word => [...new Uint8Array(Uint32Array.of(word).buffer)];

test('transparent drawing layers ignore the AI selection but respect protection and never become AI sketches', () => {
  const doc = fixture(71,38);
  const p = 33*71+34;
  doc.edit.fill(0);
  doc.protect[p]=255;
  const layer = new SketchBoard(doc,{part:null});
  layer.begin();
  layer.line(30.5,33.5,40.5,33.5,1,'#079aca');
  assert.ok(layer.commit());
  const part = layer.part();
  assert.deepEqual([part.x,part.y,part.width,part.height],[30,33,11,1]);
  assert.equal(part.mask[4],0);
  assert.deepEqual([...part.data.slice(0,4)],[7,154,202,255]);
  assert.equal(layer.reference(doc.box,doc.guide),null);
  assert.equal(doc.board.hasInk,false);
  assert.equal(doc.history.canUndo,false);
  doc.protect[p+1]=255;
  const resumed=new SketchBoard(doc,{part});
  assert.deepEqual(resumed.part(),part);
  resumed.begin();
  resumed.line(30,33,41,33,9,null);
  assert.ok(resumed.commit());
  assert.deepEqual([...resumed.part().mask],[1]);
  assert.equal(resumed.part().x,35);
  assert.equal(part.mask[0],1);
  doc.protect.fill(0);
  resumed.begin();
  resumed.line(30,33,41,33,9,null);
  assert.ok(resumed.commit());
  assert.equal(resumed.part(),null);
});
const colorAt = (image, p) => [...image.data.subarray(4 * p, 4 * p + 4)];

const brushes = ['round', 'pencil', 'marker', 'spray'];

function footprint(board, width, height, type, x, y, diameter) {
  const pixels = new Uint8Array(width * height);
  board.preview(x, y, diameter, type, (row, left, right) => {
    assert.ok(row >= 0 && row < height && left >= 0 && right <= width && left < right);
    pixels.fill(1, row * width + left, row * width + right);
  });
  return pixels;
}

test('all brush previews match the actual dab, including image edges, one-pixel taps and erasers', () => {
  const w = 101, h = 75;
  for (const type of brushes) {
    for (const [x, y, diameter] of [[24, 40, 1], [40, 30, 2], [0, 0, 9], [100.5, 74, 30], [50.5, 34, 62]]) {
      const { board, stroke } = fixture(w, h);
      const tip = footprint(board, w, h, type, x, y, diameter);
      const round = footprint(board, w, h, 'round', x, y, diameter);
      assert.equal(board.canUndo, false);
      assert.equal(stroke(x, y, x, y, diameter, '#1d90ff', type), true);
      for (let p = 0; p < tip.length; p++) {
        assert.equal(Number(!!board.pixel(p)), tip[p], type);
        assert.ok(!tip[p] || round[p]);
      }
      stroke(x, y, x, y, diameter, '#1d90ff');
      stroke(x, y, x, y, diameter, null, type);
      assert.equal(board.hasInk, false);
    }
  }
});

test('pencil is narrow and grainy, marker has a slanted chisel, spray thins toward its outer edge', () => {
  const w = 101, { board } = fixture(w, w);
  const [round, pencil, marker, spray] = brushes.map(type => footprint(board, w, w, type, 50.5, 50.5, 98));
  const index = (dx, dy) => (50 + dy) * w + 50 + dx;
  assert.equal(marker[index(36, -18)], 1);
  assert.equal(marker[index(36, 18)], 0);
  assert.equal(marker[index(-36, 18)], 1);
  let core = 0, missing = 0, inner = 0, outer = 0, rim = 0;
  for (let y = -50; y <= 50; y++) {
    for (let x = -50; x <= 50; x++) {
      const r = Math.hypot(x,y), p = index(x,y);
      if (r < 15) {
        core++;
        missing += 1 - pencil[p];
        inner += spray[p];
      }
      if (r >= 30) assert.equal(pencil[p], 0);
      if (r >= 30 && round[p]) { rim++; outer += spray[p]; }
    }
  }
  assert.ok(missing > 0 && missing < core * .35);
  assert.ok(inner > core * .6 && outer > 0 && outer < rim * .15);
});

test('brush rendering is independent of collinear event subdivision and direction', () => {
  for (const type of brushes) {
    const render = steps => {
      const { board, box, guide } = fixture(160, 97);
      const at = i => [8.5 + 144 * i, 11.5 + 72 * i];
      board.begin();
      for (let i = 0; i < Math.abs(steps); i++) {
        const from = steps > 0 ? i / steps : 1 + i / steps;
        board.line(...at(from), ...at(from + 1 / steps), 27, '#114477', type);
      }
      board.commit();
      return board.reference(box, guide);
    };
    const whole = render(1);
    assert.deepEqual(render(16), whole, type);
    assert.deepEqual(render(-1), whole, type);
  }
});

test('textured ink preserves original RGB, mask holes and upload pixels through undo and redo', () => {
  for (const type of brushes) {
    const { board, box, guide, edit, protect, stroke } = fixture(90, 25);
    for (let p = 0; p < edit.length; p++) {
      if (p % 90 < 10) edit[p] = 0;
      if (p % 90 >= 30 && p % 90 < 45) protect[p] = 255;
    }
    stroke(-20, 12, 105, 12, 20, '#6C02f8', type);
    const reference = board.reference(box, guide), paper = colorAt(reference, 0);
    for (let p = 0; p < edit.length; p++) {
      if (!edit[p] || protect[p]) assert.equal(board.pixel(p), 0);
      assert.deepEqual(colorAt(reference, p), board.pixel(p) ? [108, 2, 248, 255] : paper);
    }
    board.undo();
    assert.equal(board.reference(box, guide), null);
    board.redo();
    assert.deepEqual(board.reference(box, guide), reference);
  }
});

test('colored strokes use the mask grid across tiles without changing the masks or their history', () => {
  const { board, edit, protect, history, stroke } = fixture(129, 71);
  edit[0] = 0;
  protect[1] = 255;
  const masks = [edit.slice(), protect.slice()];
  assert.equal(stroke(-4, -2, 140, 76, 6, '#19A3f1'), true);
  const expected = new Uint8Array(edit.length);
  history.raster(-4, -2, 140, 76, 6, (y, start, end) => {
    expected.fill(1, 129 * y + start, 129 * y + end);
  });
  for (let p = 0; p < edit.length; p++) {
    const visible = expected[p] && edit[p] && !protect[p];
    if (visible) assert.deepEqual(rgba(board.pixel(p)), [25, 163, 241, 255]);
    else assert.equal(board.pixel(p), 0);
  }
  assert.deepEqual([edit, protect], masks);
  assert.equal(history.canUndo, false);
  edit[0] = 255;
  protect[1] = 0;
  assert.equal(board.pixel(0), 0);
  assert.equal(board.pixel(1), 0);
});

test('a multisegment stroke is atomic, cancel keeps redo, and no-op painting creates no history', () => {
  const { board, stroke } = fixture(70, 8);
  assert.equal(board.hasInk, false);
  assert.equal(stroke(0, 0, 69, 0, 1, null), false);
  assert.equal(board.canUndo, false);
  assert.equal(stroke(0, 0, 69, 0, 1, '#ff0000'), true);
  board.begin();
  board.line(1, 0, 40, 0, 1, '#0000ff');
  board.line(30, 0, 69, 0, 1, null);
  assert.equal(board.canUndo, false);
  assert.equal(board.commit(), true);
  assert.deepEqual(rgba(board.pixel(29)), [0, 0, 255, 255]);
  assert.equal(board.pixel(30), 0);
  assert.equal(board.undo(), true);
  assert.deepEqual(rgba(board.pixel(29)), [255, 0, 0, 255]);
  assert.deepEqual(rgba(board.pixel(69)), [255, 0, 0, 255]);
  board.begin();
  board.line(0, 0, 69, 0, 1, '#00ff00');
  board.cancel();
  assert.equal(stroke(0, 0, 69, 0, 1, '#ff0000'), false);
  assert.equal(board.canRedo, true);
  assert.equal(board.redo(), true);
  assert.equal(board.pixel(69), 0);
  assert.equal(board.undo(), true);
  assert.equal(stroke(0, 0, 69, 0, 1, null), true);
  assert.equal(board.hasInk, false);
  assert.equal(board.canRedo, false);
  board.undo();
  assert.equal(board.hasInk, true);
});

test('selection changes hide ink both on screen and in requests; undo cannot reveal locked ink', () => {
  const { board, history, stroke, box, guide } = fixture();
  assert.equal(board.reference(box, guide), null);
  stroke(1, 0, 3, 0, 1, '#ffffff');
  stroke(4, 0, 5, 0, 1, '#000000');
  history.begin();
  history.line('protect', 1, 0, 2, 0, 1);
  history.line('erase', 3, 0, 4, 0, 1);
  history.commit();
  for (let i = 1; i <= 4; i++) assert.equal(board.pixel(i), 0);
  const ref = board.reference(box, guide);
  assert.deepEqual(colorAt(ref, 5), [0, 0, 0, 255]);
  for (let i = 1; i <= 4; i++) assert.deepEqual(colorAt(ref, i), colorAt(ref, 0));
  board.undo();
  assert.equal(board.reference(box, guide), null);
  assert.equal(board.hasInk, true);
  assert.equal(board.clear(), true);
  assert.equal(board.clear(), false);
  board.undo();
  assert.equal(board.reference(box, guide), null);
  history.undo();
  const visible = board.reference(box, guide);
  assert.deepEqual(colorAt(visible, 1), [255, 255, 255, 255]);
  assert.notDeepEqual(colorAt(visible, 1), colorAt(visible, 0));
  board.redo();
  assert.equal(board.hasInk, false);
  assert.equal(board.reference(box, guide), null);
});

test('crop coordinates and downscaling align with the outgoing guide and retain thin colored strokes', () => {
  const { board, protect, stroke } = fixture(105, 71);
  const box = { x: 28, y: 23, width: 48, height: 40 };
  const guide = { width: 12, height: 10, data: new Uint8ClampedArray(12 * 10 * 4).fill(255) };
  stroke(27, 25, 27, 25, 1, '#ff0000');
  stroke(76, 43, 76, 43, 1, '#ff0000');
  stroke(47, 63, 47, 63, 1, '#ff0000');
  assert.equal(board.reference(box, guide), null);
  stroke(32, 31, 32, 31, 1, '#ffaa00');
  stroke(75, 62, 75, 62, 1, '#00aaff');
  stroke(56, 40, 56, 40, 1, '#00ff00');
  guide.data.fill(0, 4 * 25, 4 * 25 + 3);
  protect[40 * 105 + 56] = 1;
  const ref = board.reference(box, guide);
  assert.deepEqual([ref.width, ref.height], [12, 10]);
  assert.deepEqual(colorAt(ref, 119), [0, 170, 255, 255]);
  for (let i = 0; i < 119; i++) assert.deepEqual(colorAt(ref, i), colorAt(ref, 0));
  guide.data.fill(255);
  assert.deepEqual(colorAt(board.reference(box, guide), 25), [255, 170, 0, 255]);
});

test('neutral paper distinguishes gray and white ink, and clearing can be undone across tiles', () => {
  const { board, box, guide, stroke } = fixture(80, 8);
  stroke(1, 0, 4, 0, 1, '#d8d8d8');
  stroke(10, 0, 25, 0, 1, '#484848');
  stroke(40, 0, 72, 0, 1, '#ffffff');
  const original = board.reference(box, guide);
  assert.deepEqual(colorAt(original, 1), [216, 216, 216, 255]);
  assert.deepEqual(colorAt(original, 16), [72, 72, 72, 255]);
  assert.deepEqual(colorAt(original, 64), [255, 255, 255, 255]);
  assert.notDeepEqual(colorAt(original, 0), colorAt(original, 1));
  assert.notDeepEqual(colorAt(original, 0), colorAt(original, 16));
  assert.notDeepEqual(colorAt(original, 0), colorAt(original, 64));
  board.clear();
  board.undo();
  assert.deepEqual(board.reference(box, guide), original);
  assert.equal(stroke(0, 0, 79, 0, 1, null), true);
  assert.equal(board.reference(box, guide), null);
});

test('undo restores identical downscaled color when neighboring tiles share an output pixel', () => {
  const { board, box, stroke } = fixture(64, 4);
  const guide = { width: 5, height: 1, data: new Uint8ClampedArray(20).fill(255) };
  stroke(31, 1, 31, 1, 1, '#335599');
  stroke(32, 1, 32, 1, 1, '#ffcc00');
  const before = board.reference(box, guide);
  assert.notDeepEqual(colorAt(before, 2), colorAt(before, 0));
  stroke(31, 1, 31, 1, 1, null);
  board.undo();
  assert.deepEqual(board.reference(box, guide), before);
});

test('history remains bounded and does not retain empty commands', () => {
  const { board, stroke } = fixture();
  for (let i = 0; i < 140; i++) stroke(2, 2, 2, 2, 1, i % 2 ? '#121212' : '#333333');
  let steps = 0;
  while (board.undo()) steps++;
  assert.equal(steps, 120);
  assert.equal(board.hasInk, true);
  assert.equal(stroke(2, 2, 2, 2, 1, '#121212'), false);
  assert.equal(board.canRedo, true);
});
