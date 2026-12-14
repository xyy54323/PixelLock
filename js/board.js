(function (root) {
  'use strict';

  // The board lives on the original pixel grid, independent of zoom, crops and
  // the composite. Copy only touched tiles on the first write of each stroke.
  const SIDE = 32, CELLS = SIDE * SIDE;
  const MAX_TILES = 8192, MAX_COMMANDS = 120; // ~32 MiB of undo pixels

  function colorWord(color) {
    if (color === null) return 0;
    if (!/^#[\da-f]{6}$/i.test(color)) throw new RangeError('请选择有效的画笔颜色。');
    const rgb = parseInt(color.slice(1), 16);
    return new Uint32Array(Uint8Array.of(rgb >> 16, rgb >> 8, rgb, 255).buffer)[0];
  }

  // Opaque paper also works on providers that discard transparency. Prefer
  // light gray, unless a neutral pen shade would disappear into that paper.
  function paperColor(data) {
    const shades = new Uint8Array(256);
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) < 64) shades[Math.round((r + g + b) / 3)] = 1;
    }
    const tone = [216, 72, 144, 32, 240].find(t => !shades.subarray(t - 31, t + 32).some(Boolean))
      ?? Math.max(0, shades.indexOf(0));
    return 0xff000000 + tone * 0x010101;
  }

  class SketchBoard {
    #width;
    #columns;
    #edit;
    #protect;
    #grid;
    #tiles = new Map();
    #pending = null;
    #commands = [];
    #cursor = 0;
    #cost = 0;

    constructor({ base, edit, protect, history }) {
      this.#width = base.width;
      this.#columns = Math.ceil(base.width / SIDE);
      this.#edit = edit;
      this.#protect = protect;
      this.#grid = history;
    }

    get canUndo() { return !this.#pending && this.#cursor > 0; }
    get canRedo() { return !this.#pending && this.#cursor < this.#commands.length; }
    get hasInk() { return this.#tiles.size > 0; }

    // Hide existing ink when a selection shrinks. Restoring the mask reveals
    // it again, but drawing in a locked area never stores any new ink.
    pixel(index) {
      if (!this.#edit[index] || this.#protect[index]) return 0;
      const y = Math.floor(index / this.#width), x = index - y * this.#width;
      const tile = this.#tiles.get(Math.floor(y / SIDE) * this.#columns + Math.floor(x / SIDE));
      return tile ? tile[(y % SIDE) * SIDE + x % SIDE] : 0;
    }

    begin() {
      if (this.#pending) throw new Error('请先结束当前笔画。');
      this.#pending = new Map();
    }

    line(x0, y0, x1, y1, diameter, color) {
      if (!this.#pending) throw new Error('请先开始绘制草稿。');
      const value = colorWord(color);
      this.#grid.raster(x0, y0, x1, y1, diameter, (y, left, right) => {
        const strip = Math.floor(y / SIDE) * this.#columns;
        const row = y * this.#width;
        for (let x = left; x < right;) {
          const column = Math.floor(x / SIDE), key = strip + column;
          const end = Math.min(right, (column + 1) * SIDE);
          let tile = this.#tiles.get(key);
          let offset = (y % SIDE) * SIDE + x % SIDE;
          for (; x < end; x++, offset++) {
            const p = row + x;
            if (!this.#edit[p] || this.#protect[p] || (tile?.[offset] ?? 0) === value) continue;
            if (!this.#pending.has(key)) {
              this.#pending.set(key, tile);
              tile = tile ? tile.slice() : new Uint32Array(CELLS);
              this.#tiles.set(key, tile);
            }
            tile[offset] = value;
          }
        }
      });
    }

    // A command holds the inactive version of each tile. The same swap works
    // for undo, redo and discarding a partially drawn stroke.
    #swap(command) {
      for (const [key, saved] of command) {
        command.set(key, this.#tiles.get(key));
        if (saved) this.#tiles.set(key, saved);
        else this.#tiles.delete(key);
      }
    }

    cancel() {
      if (!this.#pending) return;
      this.#swap(this.#pending);
      this.#pending = null;
    }

    commit() {
      const command = this.#pending;
      if (!command) return false;
      this.#pending = null;
      for (const [key, saved] of command) {
        const tile = this.#tiles.get(key);
        if (tile && !tile.some(Boolean)) this.#tiles.delete(key);
        if (saved ? tile?.every((value, i) => value === saved[i]) : !this.#tiles.has(key)) {
          command.delete(key);
        }
      }
      if (!command.size) return false;
      while (this.#commands.length > this.#cursor) this.#cost -= this.#commands.pop().size;
      this.#commands.push(command);
      this.#cost += command.size;
      // Even clearing a very large drawing in one step must be reversible.
      while (this.#commands.length > 1 && (this.#commands.length > MAX_COMMANDS || this.#cost > MAX_TILES)) {
        this.#cost -= this.#commands.shift().size;
      }
      this.#cursor = this.#commands.length;
      return true;
    }

    clear() {
      if (this.#pending || !this.hasInk) return false;
      this.#pending = this.#tiles;
      this.#tiles = new Map();
      return this.commit();
    }

    undo() {
      if (!this.canUndo) return false;
      this.#swap(this.#commands[--this.#cursor]);
      return true;
    }

    redo() {
      if (!this.canRedo) return false;
      this.#swap(this.#commands[this.#cursor++]);
      return true;
    }

    reference(box, guide) {
      if (!this.hasInk) return null;
      const { width, height } = guide;
      const result = typeof ImageData === 'function' ? new ImageData(width, height) :
        { width, height, data: new Uint8ClampedArray(width * height * 4) };
      const pixels = new Uint32Array(result.data.buffer);
      let any = false;
      // Project ink forward so that one-pixel strokes survive downscaling.
      // Test both masks: neither protected source pixels nor locked output
      // pixels can receive ink, even when resizing merges neighboring pixels.
      // Stable spatial order also keeps collisions reproducible after undo.
      const keys = [...this.#tiles.keys()].sort((a, b) => a - b);
      for (const key of keys) {
        const tile = this.#tiles.get(key);
        const x0 = (key % this.#columns) * SIDE, y0 = Math.floor(key / this.#columns) * SIDE;
        const right = Math.min(x0 + SIDE, box.x + box.width);
        const bottom = Math.min(y0 + SIDE, box.y + box.height);
        for (let y = Math.max(y0, box.y); y < bottom; y++) {
          const row = Math.floor((y - box.y + .5) * height / box.height) * width;
          for (let x = Math.max(x0, box.x); x < right; x++) {
            const ink = tile[(y - y0) * SIDE + x - x0], p = y * this.#width + x;
            if (!ink || !this.#edit[p] || this.#protect[p]) continue;
            const dest = row + Math.floor((x - box.x + .5) * width / box.width);
            if (guide.data[dest * 4] < 128) continue;
            pixels[dest] = ink;
            any = true;
          }
        }
      }
      if (!any) return null;
      const paper = paperColor(result.data);
      for (let i = 0; i < pixels.length; i++) if (!pixels[i]) pixels[i] = paper;
      return result;
    }
  }

  root.SketchBoard = SketchBoard;
  if (typeof module !== 'undefined' && module.exports) module.exports = SketchBoard;
})(globalThis);
