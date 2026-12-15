(function (root) {
  'use strict';

  const SIDE = 64;
  const CELLS = SIDE * SIDE;
  const MAX_BYTES = 64 * 1024 * 1024;
  const MAX_COMMANDS = 120;
  const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

  // A command owns only changed tiles. XOR is its own inverse, so undo and
  // redo share one delta, even for imported masks with intermediate values.
  function xorTile(tile, stride, delta, restore) {
    const { pixels, start, w, h } = tile;
    let k = 0;
    for (let y = 0; y < h; y++) {
      let p = start + y * stride;
      for (let j = 0; j < w; j++, p++, k++) {
        if (restore) pixels[p] ^= delta[k];
        else delta[k] ^= pixels[p];
      }
    }
  }

  function compress(delta, scratch) {
    let count = 0;
    for (let i = 0; i < delta.length;) {
      const start = i, value = delta[i++];
      if (!value) continue;
      while (i < delta.length && delta[i] === value) i++;
      // Keep raw bytes if run-length encoding would cost more.
      if ((count + 1) * 4 > delta.length) return delta;
      // 8-bit XOR value, 12-bit length minus one, 12-bit start in a 64x64 tile.
      scratch[count++] = (value << 24) | ((i - start - 1) << 12) | start;
    }
    return count ? scratch.slice(0, count) : null;
  }

  class MaskHistory {
    #width;
    #height;
    #columns;
    #layers;
    #pending = null;
    #history = [];
    #cursor = 0;
    #bytes = 0;
    #scratch = new Uint32Array(CELLS / 4);

    constructor(width, height, edit, protect) {
      const valid = m => (m instanceof Uint8Array || m instanceof Uint8ClampedArray)
        && m.length === width * height;
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
          || !valid(edit) || !valid(protect)
          || (edit.buffer === protect.buffer && Math.abs(edit.byteOffset - protect.byteOffset) < edit.length)) {
        throw new TypeError('编辑和保护蒙版必须与图像同尺寸，且不能共享同一区域。');
      }
      this.#width = width;
      this.#height = height;
      this.#columns = Math.ceil(width / SIDE);
      this.#layers = [edit, protect];
    }

    get canUndo() { return !this.#pending && this.#cursor > 0; }
    get canRedo() { return !this.#pending && this.#cursor < this.#history.length; }
    // Optional selection metadata follows the same undo cursor as its pixels.
    get selection() { return this.#history[this.#cursor-1]?.selection; }

    begin() {
      if (this.#pending) throw new Error('请先结束当前笔画。');
      this.#pending = new Map();
    }

    #check() {
      if (!this.#pending) throw new Error('请先开始一次蒙版编辑。');
    }

    // Copy a tile immediately before its first write in this command.
    #capture(pixels, x, y) {
      const w = Math.min(SIDE, this.#width - x), h = Math.min(SIDE, this.#height - y);
      const start = y * this.#width + x;
      const data = new Uint8Array(w * h);
      for (let row = 0; row < h; row++) {
        const p = start + row * this.#width;
        data.set(pixels.subarray(p, p + w), row * w);
      }
      return { pixels, start, w, h, data };
    }

    #span(layer, y, left, right, value) {
      const pixels = this.#layers[layer], row = y * this.#width;
      const ty = Math.floor(y / SIDE);
      for (let x = left; x < right;) {
        const tx = Math.floor(x / SIDE);
        const end = Math.min((tx + 1) * SIDE, right);
        const key = (ty * this.#columns + tx) * 2 + layer;
        if (!this.#pending.has(key)) {
          let i = row + x;
          while (i < row + end && pixels[i] === value) i++;
          if (i === row + end) {
            x = end;
            continue;
          }
          this.#pending.set(key, this.#capture(pixels, tx * SIDE, ty * SIDE));
        }
        pixels.fill(value, row + x, row + end);
        x = end;
      }
    }

    line(mode, x0, y0, x1, y1, diameter) {
      this.#check();
      if (!['edit', 'protect', 'erase'].includes(mode)) throw new RangeError('画笔参数无效。');
      this.raster(x0, y0, x1, y1, diameter, (y, left, right) => {
        if (mode !== 'protect') this.#span(0, y, left, right, mode === 'edit' ? 255 : 0);
        if (mode !== 'edit') this.#span(1, y, left, right, mode === 'protect' ? 255 : 0);
      });
    }

    // A hover is a read-only, zero-length stroke on the same pixel grid.
    preview(x, y, diameter, span) {
      this.raster(x, y, x, y, diameter, span);
    }

    // Rasterize a swept disk as one interval per scanline. This stays
    // continuous for fast pointer movements without sampling intermediate dots.
    raster(x0, y0, x1, y1, diameter, span) {
      if (![x0, y0, x1, y1, diameter].every(Number.isFinite) || diameter <= 0) {
        throw new RangeError('画笔参数无效。');
      }
      if (diameter < 2) {
        // A one-pixel click on a grid corner must hit the containing pixel.
        x0 = Math.floor(x0) + 0.5;
        y0 = Math.floor(y0) + 0.5;
        x1 = Math.floor(x1) + 0.5;
        y1 = Math.floor(y1) + 0.5;
      }
      if (y0 > y1) {
        [x0, x1] = [x1, x0];
        [y0, y1] = [y1, y0];
      }
      const r = Math.max(0.5, diameter / 2);
      const dx = x1 - x0, dy = y1 - y0;
      const offset = dy ? r * dx / Math.hypot(dx, dy) : 0;
      const top = Math.max(0, Math.ceil(y0 - r - 0.5));
      const bottom = Math.min(this.#height, Math.floor(y1 + r - 0.5) + 1);
      for (let y = top; y < bottom; y++) {
        const v = y + 0.5 - y0;
        // Extremal circle centers for each side of the capsule at this row.
        const a = dy ? clamp((v - offset) / dy, 0, 1) : Number(dx < 0);
        const b = dy ? clamp((v + offset) / dy, 0, 1) : Number(dx >= 0);
        const l = x0 + a * dx - Math.sqrt(Math.max(0, r * r - (v - a * dy) ** 2));
        const u = x0 + b * dx + Math.sqrt(Math.max(0, r * r - (v - b * dy) ** 2));
        const left = Math.max(0, Math.ceil(l - 0.5));
        const right = Math.min(this.#width, Math.floor(u - 0.5) + 1);
        if (right > left) span(y, left, right);
      }
    }

    rect(x0, y0, x1, y1) {
      this.#check();
      if (![x0, y0, x1, y1].every(Number.isFinite)) throw new RangeError('选区坐标无效。');
      if (x0 === x1 || y0 === y1) return;
      const left = Math.max(0, Math.floor(Math.min(x0, x1)));
      const right = Math.min(this.#width, Math.ceil(Math.max(x0, x1)));
      const top = Math.max(0, Math.floor(Math.min(y0, y1)));
      const bottom = Math.min(this.#height, Math.ceil(Math.max(y0, y1)));
      for (let y = top; y < bottom; y++) this.#span(0, y, left, right, 255);
    }

    // Apply a binary crop as one undoable edit. A subtract operation must
    // leave the protection layer and the original edit underneath it intact.
    applyMask(mask, box, mode = 'add') {
      this.#check();
      const { x, y, width, height } = box || {};
      if (!['add', 'subtract', 'replace'].includes(mode)) throw new RangeError('未知的选区操作。');
      if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1
          || x + width > this.#width || y + height > this.#height
          || !(mask instanceof Uint8Array || mask instanceof Uint8ClampedArray)
          || mask.length !== width * height) throw new RangeError('智能选区与图像范围不匹配。');
      for (let i = 0; i < mask.length; i++) {
        if (mask[i] !== 0 && mask[i] !== 255) throw new RangeError('智能选区必须为黑白蒙版。');
      }
      const [edit, protect] = this.#layers;
      if (mask.buffer === edit.buffer) mask = new Uint8Array(mask);
      const replace = mode === 'replace', ink = mode === 'subtract' ? 0 : 255;
      const left = replace ? 0 : x, right = replace ? this.#width : x + width;
      const bottom = replace ? this.#height : y + height;
      for (let row = replace ? 0 : y; row < bottom; row++) {
        const offset = row * this.#width, src = (row - y) * width - x;
        const inRow = row >= y && row < y + height;
        let last = -1, start = left;
        for (let col = left; col < right; col++) {
          const hit = inRow && col >= x && col < x + width && mask[src + col];
          const value = protect[offset + col] ? -1 : hit ? ink : replace ? 0 : -1;
          if (value === last) continue;
          if (last !== -1) this.#span(0, row, start, col, last);
          last = value;
          start = col;
        }
        if (last !== -1) this.#span(0, row, start, right, last);
      }
    }

    clear(mode) {
      this.#check();
      if (!['edit', 'protect', 'all'].includes(mode)) throw new RangeError('未知的蒙版类型。');
      for (let y = 0; y < this.#height; y++) {
        if (mode !== 'protect') this.#span(0, y, 0, this.#width, 0);
        if (mode !== 'edit') this.#span(1, y, 0, this.#width, 0);
      }
    }

    fill() { this.rect(0, 0, this.#width, this.#height); }

    cancel() {
      if (!this.#pending) return;
      for (const { pixels, start, w, h, data } of this.#pending.values()) {
        for (let y = 0; y < h; y++) {
          pixels.set(data.subarray(y * w, (y + 1) * w), start + y * this.#width);
        }
      }
      this.#pending = null;
    }

    commit(selection) {
      if (!this.#pending) return false;
      const tiles = [];
      let size = 0;
      for (const tile of this.#pending.values()) {
        xorTile(tile, this.#width, tile.data, false);
        tile.data = compress(tile.data, this.#scratch);
        if (tile.data) {
          tiles.push(tile);
          size += tile.data.byteLength + 192; // include estimated per-tile overhead
        }
      }
      this.#pending = null;
      if (!tiles.length) return false;
      while (this.#history.length > this.#cursor) this.#bytes -= this.#history.pop().size;
      if (selection) size += selection.bytes;
      this.#history.push({ tiles, size, selection });
      this.#bytes += size;
      while (this.#bytes > MAX_BYTES || this.#history.length > MAX_COMMANDS) {
        this.#bytes -= this.#history.shift().size;
      }
      this.#cursor = this.#history.length;
      return true;
    }

    #apply({ tiles }) {
      const scratch = new Uint8Array(this.#scratch.buffer);
      for (const tile of tiles) {
        let delta = tile.data;
        if (delta instanceof Uint32Array) {
          scratch.fill(0);
          for (const word of delta) {
            const start = word & 4095;
            scratch.fill(word >>> 24, start, start + 1 + ((word >>> 12) & 4095));
          }
          delta = scratch;
        }
        xorTile(tile, this.#width, delta, true);
      }
    }

    undo() {
      if (!this.canUndo) return false;
      this.#apply(this.#history[--this.#cursor]);
      return true;
    }

    redo() {
      if (!this.canRedo) return false;
      this.#apply(this.#history[this.#cursor++]);
      return true;
    }
  }

  root.MaskHistory = MaskHistory;
  if (typeof module !== 'undefined' && module.exports) module.exports = MaskHistory;
})(globalThis);
