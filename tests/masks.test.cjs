const test = require('node:test');
const assert = require('node:assert/strict');
const MaskHistory = require('../js/masks.js');

function fixture(width = 12, height = 8) {
  const edit = new Uint8Array(width * height);
  const protect = new Uint8Array(edit.length);
  const history = new MaskHistory(width, height, edit, protect);
  return { edit, protect, history };
}

function command(history, draw) {
  history.begin();
  draw();
  return history.commit();
}

test('smart corrections follow mask undo, redo and branching after manual edits', () => {
  const {edit, history} = fixture();
  const selection = {radius:1, bytes:4};
  const box = {x:1,y:0,width:3,height:1};
  history.begin();
  history.applyMask(Uint8Array.of(255,255,255),box);
  assert.ok(history.commit(selection));
  assert.equal(history.selection,selection);
  command(history,() => history.line('erase',1,0,1,0,1));
  assert.equal(history.selection,undefined);
  assert.equal(edit[1],0);
  history.undo();
  assert.equal(history.selection,selection);
  assert.equal(edit[1],255);
  history.undo();
  assert.equal(history.selection,undefined);
  history.redo();
  assert.equal(history.selection,selection);
  command(history,() => history.rect(4,0,6,2));
  assert.equal(history.canRedo,false);
  assert.equal(history.selection,undefined);
  assert.equal(edit[1],255);
});

test('one brush drag is atomic across both layers, and erase clears both', () => {
  const { edit, protect, history } = fixture();
  assert.equal(history.canUndo, false);
  history.begin();
  history.line('edit', 1, 1, 7, 1, 1);
  history.line('edit', 7, 1, 7, 6, 1);
  history.line('protect', 3, 1, 4, 1, 1);
  assert.equal(edit[15], 255);
  assert.equal(protect[15], 255);
  history.line('erase', 3, 1, 3, 1, 1);
  assert.equal(edit[15], 0);
  assert.equal(protect[15], 0);
  assert.equal(history.commit(), true);
  assert.equal(edit.filter(Boolean).length, 11);
  assert.equal(protect.filter(Boolean).length, 1);
  const snapshot = [edit.slice(), protect.slice()];
  assert.equal(history.undo(), true);
  assert.ok(!edit.some(Boolean) && !protect.some(Boolean));
  assert.equal(history.undo(), false);
  assert.equal(history.redo(), true);
  assert.deepEqual([edit, protect], snapshot);
  assert.equal(history.redo(), false);
});

test('swept disks match pixel-to-segment distance, including clipping and diagonal drags', () => {
  const width = 131, height = 99;
  const { edit, history } = fixture(width, height);
  for (const [x0, y0, x1, y1, d] of [
    [-20, -42, 148, 93, 9], [0.5, 42.5, 130.5, 75.5, 1], [90, 35, -20, 35, 4],
    [59.2, 89, 58.7, -33, 7.2], [63.5, 63.5, 63.5, 63.5, 11], [-50, 0, -40, 99, 3]
  ]) {
    history.begin();
    history.line('edit', x0, y0, x1, y1, d);
    const dx = x1 - x0, dy = y1 - y0;
    const reference = new Uint8Array(edit.length);
    for (let p = 0; p < edit.length; p++) {
      const x = p % width + 0.5 - x0, y = Math.floor(p / width) + 0.5 - y0;
      const t = Math.min(1, Math.max(0, (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
      if ((x - dx * t) ** 2 + (y - dy * t) ** 2 <= d * d / 4) reference[p] = 255;
    }
    assert.deepEqual(edit, reference);
    history.cancel();
    assert.equal(edit.some(Boolean), false);
    assert.equal(history.canUndo, false);
  }
});

test('reversed, clipped rectangles use half-open coordinates and preserve protected pixels', () => {
  const { edit, protect, history } = fixture(4, 3);
  protect[5] = 91;
  assert.equal(command(history, () => history.rect(2, 2, -7, -30)), true);
  assert.deepEqual([...edit], [255, 255, 0, 0, 255, 255, 0, 0, 0, 0, 0, 0]);
  assert.equal(command(history, () => history.rect(2, 2, 2, 4)), false);
  command(history, () => history.fill());
  assert.equal(edit.every(v => v === 255), true);
  assert.equal(protect[5], 91);
  command(history, () => history.clear('edit'));
  assert.equal(protect[5], 91);
  assert.equal(edit.some(Boolean), false);
  history.undo();
  command(history, () => history.clear('protect'));
  assert.equal(protect[5], 0);
  assert.equal(edit.every(v => v === 255), true);
  history.undo();
  command(history, () => history.clear('all'));
  assert.ok(!edit.some(Boolean) && !protect.some(Boolean));
  history.undo();
  assert.equal(protect[5], 91);
  assert.equal(edit.every(v => v === 255), true);
});

test('cancel and net-zero commands keep redo, a real new branch discards it', () => {
  const { edit, protect, history } = fixture();
  command(history, () => history.fill());
  history.undo();
  history.begin();
  history.fill();
  history.line('protect', 0, 0, 10, 6, 9);
  assert.equal(history.redo(), false);
  history.cancel();
  assert.equal(history.canRedo, true);
  assert.ok(!edit.some(Boolean) && !protect.some(Boolean));
  const empty = command(history, () => {
    history.rect(1, 1, 6, 8);
    history.clear('all');
  });
  assert.equal(empty, false);
  assert.equal(history.canRedo, true);
  assert.equal(command(history, () => history.clear('all')), false);
  command(history, () => history.rect(1, 1, 2, 2));
  assert.equal(history.canRedo, false);
  assert.equal(history.canUndo, true);
});

test('dense grayscale, sparse runs, full tiles and partial edge tiles survive repeated playback', () => {
  const { edit, protect, history } = fixture(129, 131);
  for (let i = 0; i < edit.length; i++) edit[i] = (i * 47) % 256;
  protect.fill(255);
  protect[protect.length - 1] = 33;
  const before = [edit.slice(), protect.slice()];
  command(history, () => history.clear('all'));
  command(history, () => history.line('edit', 0, 130, 128, 130, 1));
  const after = [edit.slice(), protect.slice()];
  for (let i = 0; i < 3; i++) {
    history.undo();
    assert.ok(!edit.some(Boolean) && !protect.some(Boolean));
    history.undo();
    assert.deepEqual([edit, protect], before);
    history.redo();
    history.redo();
    assert.deepEqual([edit, protect], after);
  }
});

test('history prunes oldest entries, without corrupting the remaining buffer', () => {
  const { edit, history } = fixture(1, 1);
  for (let i = 0; i < 125; i++) {
    command(history, () => i % 2 ? history.clear('edit') : history.fill());
  }
  let count = 0;
  while (history.undo()) count++;
  assert.equal(count, 120);
  assert.equal(edit[0], 255);
  while (history.redo()) count--;
  assert.equal(count, 0);
  assert.equal(edit[0], 255);
});

test('invalid input cannot corrupt the masks or start nested transactions', () => {
  const { edit, history } = fixture();
  assert.throws(() => new MaskHistory(12, 8, edit, edit), TypeError);
  assert.throws(() => new MaskHistory(1, 1, edit, edit.slice()), TypeError);
  assert.throws(() => history.fill());
  history.begin();
  assert.throws(() => history.begin());
  assert.throws(() => history.line('edit', 0, 0, 1, 1, 0), RangeError);
  assert.throws(() => history.line('invalid', 0, 0, 1, 1, 3), RangeError);
  assert.throws(() => history.rect(0, 0, Infinity, 3), RangeError);
  assert.throws(() => history.clear('unknown'), RangeError);
  assert.equal(history.commit(), false);
});

test('hover spans match a click at any edge and diameter without consuming redo', () => {
  const width = 83, height = 60;
  const { edit, protect, history } = fixture(width, height);
  command(history, () => history.fill());
  history.undo();
  for (const [x, y, size] of [
    [0, 0, 1], [1.99, 2.01, 1], [30, 22, 2], [51.5, 33.5, 8],
    [0, 42.1, 27], [82.9, 59.9, 14], [37.1, 36.2, 500]
  ]) {
    const expected = new Uint8Array(edit.length);
    history.preview(x, y, size, (row, start, end) => {
      assert.ok(row >= 0 && row < height && start >= 0 && end <= width && end > start);
      expected.fill(255, row * width + start, row * width + end);
    });
    assert.equal(history.canUndo, false);
    assert.equal(history.canRedo, true);
    assert.ok(!edit.some(Boolean) && !protect.some(Boolean));
    if (size === 1) {
      assert.equal(expected.filter(Boolean).length, 1);
      assert.equal(expected[Math.floor(y) * width + Math.floor(x)], 255);
    }
    history.begin();
    history.line('edit', x, y, x, y, size);
    assert.deepEqual(edit, expected);
    history.cancel();
  }
});
