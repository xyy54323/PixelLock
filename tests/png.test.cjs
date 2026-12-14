const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { inflateSync } = require('node:zlib');
const ImagePng = require('../js/png.js');

// Bitwise implementation independent of the encoder's CRC lookup table.
function crc32(bytes) {
  let value = -1;
  for (const byte of bytes) {
    value ^= byte;
    for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (-(value & 1) & 0xedb88320);
  }
  return (~value) >>> 0;
}

async function verify(blob, { width, height, data }) {
  assert.equal(blob.type, 'image/png');
  const file = Buffer.from(await blob.arrayBuffer());
  assert.equal(file.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const compressed = [];
  let cursor = 8;
  let final = false;
  while (cursor < file.length) {
    const size = file.readUInt32BE(cursor);
    const type = file.toString('ascii', cursor + 4, cursor + 8);
    const end = cursor + 8 + size;
    const payload = file.subarray(cursor + 8, end);
    assert.equal(file.readUInt32BE(end), crc32(file.subarray(cursor + 4, end)), type + ' CRC');
    if (cursor === 8) {
      assert.equal(type, 'IHDR');
      assert.equal(payload.readUInt32BE(0), width);
      assert.equal(payload.readUInt32BE(4), height);
      assert.deepEqual([...payload.subarray(8)], [8, 6, 0, 0, 0]);
    } else if (type === 'IEND') {
      assert.equal(size, 0);
      assert.equal(end + 4, file.length);
      final = true;
    } else {
      assert.equal(type, 'IDAT');
      compressed.push(payload);
    }
    cursor = end + 4;
  }
  assert.ok(final);
  const raw = inflateSync(Buffer.concat(compressed));
  const stride = width * 4;
  assert.equal(raw.length, (stride + 1) * height);
  const decoded = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    const offset = y * (stride + 1);
    const filter = raw[offset];
    assert.ok([0, 1, 2].includes(filter));
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      let prediction = 0;
      if (filter === 1 && x >= 4) prediction = decoded[i - 4];
      if (filter === 2 && y > 0) prediction = decoded[i - stride];
      decoded[i] = (raw[offset + 1 + x] + prediction) & 255;
    }
  }
  assert.deepEqual(decoded, data);
}

function noisyImage(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 42;
  for (let i = 0; i < data.length; i++) {
    seed = Math.imul(seed, 1664525) + 1013904223;
    data[i] = seed >>> 24;
  }
  return { width, height, data };
}

test('PNG preserves RGB at every alpha, including hidden colors and byte offsets', async () => {
  assert.equal(globalThis.ImagePng, ImagePng);
  const storage = new Uint8ClampedArray(1028);
  const data = storage.subarray(2, -2);
  for (let i = 0; i < 256; i++) data.set([198, 37, 254 - i, i], i * 4);
  const image = { width: 1, height: 256, data };
  const before = storage.slice();
  await verify(await ImagePng.encode(image), image);
  assert.deepEqual(storage, before);
});

test('PNG round-trips multiple row batches through a single zlib stream', async () => {
  const image = noisyImage(523, 193);
  await verify(await ImagePng.encode(image), image);
});

test('classic script works without CompressionStream across stored block boundaries', async () => {
  const scope = { Blob, Uint8ClampedArray, Uint8Array };
  runInNewContext(readFileSync(require.resolve('../js/png.js'), 'utf8'), scope);
  for (const image of [noisyImage(1, 1), noisyImage(17482, 5), noisyImage(257, 311)]) {
    await verify(await scope.ImagePng.encode(image), image);
  }
});

test('PNG rejects invalid dimensions and mismatched pixel buffers', async () => {
  const image = noisyImage(2, 2);
  for (const invalid of [{ width: 0 }, { width: 4 }, { height: 2.5 }, { data: [] }]) {
    await assert.rejects(ImagePng.encode({ ...image, ...invalid }), TypeError);
  }
});
