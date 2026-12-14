(function (root) {
  'use strict';

  const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < crcTable.length; i++) {
    let n = i;
    for (let bit = 0; bit < 8; bit++) {
      n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
    }
    crcTable[i] = n;
  }

  function uint32(value) {
    return Uint8Array.of(value >>> 24, value >>> 16, value >>> 8, value);
  }

  function chunk(type, bytes) {
    const name = Uint8Array.from(type, c => c.charCodeAt(0));
    let crc = 0xffffffff;
    for (const part of [name, bytes]) {
      for (let i = 0; i < part.length; i++) {
        crc = crcTable[(crc ^ part[i]) & 255] ^ (crc >>> 8);
      }
    }
    return new Blob([uint32(bytes.length), name, bytes, uint32(~crc)]);
  }

  // Filter the straight RGBA bytes directly. Never round-trip through a canvas,
  // which would lose hidden RGB and may quantize translucent pixels.
  function* scanlines(width, height, rgba, filter) {
    const stride = width * 4;
    const batch = Math.max(1, Math.floor(131072 / (stride + 1)));
    for (let y = 0; y < height; y += batch) {
      const rows = Math.min(height - y, batch);
      const buffer = new Uint8Array(rows * (stride + 1));
      let out = 0;
      for (let row = 0; row < rows; row++) {
        const start = (y + row) * stride;
        const end = start + stride;
        if (!filter) {
          buffer[out++] = 0;
          buffer.set(rgba.subarray(start, end), out);
          out += stride;
          continue;
        }

        // Choose Sub or Up by sampling horizontal and vertical differences.
        let score = 0;
        if (start) {
          for (let i = start; i < end; i += 64) {
            const left = i === start ? 0 : rgba[i - 4];
            score += Math.abs(rgba[i] - left) - Math.abs(rgba[i] - rgba[i - stride]);
          }
        }
        const up = score > 0;
        buffer[out++] = up ? 2 : 1;
        const offset = up ? stride : 4;
        let i = start;
        if (!up) {
          for (; i < start + 4; i++) buffer[out++] = rgba[i];
        }
        for (; i < end; i++) buffer[out++] = rgba[i] - rgba[i - offset];
      }
      yield buffer;
    }
  }

  // A valid zlib stream using stored DEFLATE blocks for older browsers.
  function* storedBlocks(rows) {
    yield Uint8Array.of(0x78, 0x01);
    let a = 1, b = 0;
    for (const bytes of rows) {
      for (let i = 0; i < bytes.length; i += 65535) {
        const size = Math.min(65535, bytes.length - i);
        const block = new Uint8Array(5 + size);
        block.set([0, size, size >>> 8, ~size, ~size >>> 8]);
        block.set(bytes.subarray(i, i + size), 5);
        for (let j = i; j < i + size; j++) {
          a += bytes[j];
          b += a;
        }
        a %= 65521;
        b %= 65521;
        yield block;
      }
    }
    yield Uint8Array.of(1, 0, 0, 255, 255, ...uint32((b << 16) | a));
  }

  async function encode({ width, height, data }) {
    if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 0x7fffffff)
        || !(data instanceof Uint8ClampedArray || data instanceof Uint8Array)
        || data.length !== width * height * 4) {
      throw new TypeError('PNG 导出需要有效的图像尺寸和对应的 RGBA 像素。');
    }

    const header = Uint8Array.of(...uint32(width), ...uint32(height), 8, 6, 0, 0, 0);
    const parts = [signature, chunk('IHDR', header)];
    const native = typeof CompressionStream === 'function' && typeof ReadableStream === 'function';
    const rows = scanlines(width, height, data, native);
    if (native) {
      const source = new ReadableStream({
        pull(controller) {
          const next = rows.next();
          if (next.done) controller.close();
          else controller.enqueue(next.value);
        }
      });
      const reader = source.pipeThrough(new CompressionStream('deflate')).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.length) parts.push(chunk('IDAT', value));
      }
    } else {
      for (const block of storedBlocks(rows)) parts.push(chunk('IDAT', block));
    }
    parts.push(chunk('IEND', new Uint8Array(0)));
    return new Blob(parts, { type: 'image/png' });
  }

  root.ImagePng = { encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ImagePng;
})(globalThis);
