(function (root) {
  'use strict';

  const workerURL = new URL('align-worker.js', document.currentScript.src);

  function checkSize(width, height) {
    if (![width, height].every(n => Number.isInteger(n) && n > 0)) {
      throw new Error('图片尺寸无效，请换一张图片。');
    }
    if (Math.max(width, height) > 16384 || width * height > 24000000) {
      throw new Error('图片过大。单边不能超过 16,384 像素，总像素不能超过 2,400 万。');
    }
  }

  // Reject oversized images from headers before allocating the decoded raster.
  // Check signatures too, since dragged files may have no MIME type.
  async function identify(file) {
    const bytes = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
    const buf = new DataView(bytes.buffer);
    if (bytes.length >= 24 && buf.getUint32(0) === 0x89504e47 && buf.getUint32(4) === 0x0d0a1a0a) {
      checkSize(buf.getUint32(16), buf.getUint32(20));
      return 'image/png';
    }
    if (bytes.length >= 30 && buf.getUint32(0) === 0x52494646 && buf.getUint32(8) === 0x57454250) {
      const tag = buf.getUint32(12);
      if (tag === 0x56503858) { // VP8X
        checkSize((buf.getUint32(24,true) & 0xffffff) + 1, (buf.getUint32(26,true) >>> 8) + 1);
      } else if (tag === 0x5650384c) { // VP8L
        const size = buf.getUint32(21,true);
        checkSize((size & 0x3fff) + 1, ((size >>> 14) & 0x3fff) + 1);
      } else if (tag === 0x56503820) { // VP8
        checkSize(buf.getUint16(26,true) & 0x3fff, buf.getUint16(28,true) & 0x3fff);
      }
      return 'image/webp';
    }
    if (bytes[0] === 255 && bytes[1] === 216) {
      // Skip JPEG metadata without reading long EXIF / ICC segments into memory.
      let pos = 2, offset = 0, header = buf;
      while (pos + 9 <= file.size) {
        if (pos + 9 > offset + header.byteLength) {
          offset = pos;
          header = new DataView(await file.slice(pos, pos + 65536).arrayBuffer());
        }
        const i = pos - offset;
        if (header.getUint8(i) !== 255) break;
        const marker = header.getUint8(i + 1);
        if (marker === 255) { pos++; continue; }
        if (marker === 0xda || marker === 0xd9) break;
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4,0xc8,0xcc].includes(marker)) {
          checkSize(header.getUint16(i + 7), header.getUint16(i + 5));
          return 'image/jpeg';
        }
        const length = header.getUint16(i + 2);
        if (length < 2) break;
        pos += length + 2;
      }
    }
    throw new Error('无法识别图片，请选择有效的 PNG、JPEG 或 WebP 文件。');
  }

  // Direct native frame copies keep the RGB of fully transparent PNG pixels.
  // Requesting a converted frame via copyTo({format}) may premultiply alpha.
  async function straightRGBA(file, type) {
    let decoder, frame;
    try {
      decoder = new ImageDecoder({ data: file.stream(), type, premultiplyAlpha: 'none' });
      frame = (await decoder.decode({ frameIndex: 0 })).image;
      if (frame.rotation || frame.flip || !['BGRA','RGBA'].includes(frame.format)) return null;
      const { width, height } = frame.visibleRect;
      checkSize(width, height);
      const result = new ImageData(width, height);
      const data = result.data;
      await frame.copyTo(data);
      if (frame.format === 'BGRA') {
        for (let i = 0; i < data.length; i += 4) {
          const b = data[i];
          data[i] = data[i + 2];
          data[i + 2] = b;
        }
      }
      return result;
    } finally {
      if (frame) frame.close();
      if (decoder) decoder.close();
    }
  }

  function surface(width, height) {
    const canvas = new OffscreenCanvas(width, height);
    return canvas.getContext('2d', { willReadFrequently: true });
  }

  async function readPixels(file, forReference) {
    if (!(file instanceof Blob) || !file.size) throw new Error('请选择有效的图片文件。');
    let type;
    try {
      type = await identify(file);
    } catch (error) {
      if (error instanceof DOMException) throw new Error('无法读取图片，请检查文件是否存在并重新打开。');
      throw error;
    }
    if (!forReference && type !== 'image/jpeg' && typeof ImageDecoder === 'function') {
      const raw = await straightRGBA(file, type).catch(() => null);
      if (raw) return raw;
    }
    // Native image decoding applies EXIF orientation to photographs.
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      throw new Error('图片解码失败，文件可能已损坏。请换一张 PNG、JPEG 或 WebP 图片。');
    }
    try {
      const { width, height } = bitmap;
      checkSize(width, height);
      // Draw a reference straight into a bounded canvas. Its proportions are
      // independent of the crop and its original file metadata stays local.
      const scale = forReference ? Math.min(1, 1536 / Math.max(width, height)) : 1;
      const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
      const ctx = surface(w, h);
      if (scale < 1) ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, w, h);
      const result = ctx.getImageData(0, 0, w, h);
      if (forReference) {
        const data = result.data;
        let visible = false;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i+3]) visible = true;
          else data[i] = data[i+1] = data[i+2] = 0;
        }
        if (!visible) throw new Error('参考图完全透明，请选择有可见内容的图片。');
      }
      return result;
    } catch (error) {
      if (error instanceof DOMException || error instanceof TypeError) {
        throw new Error('无法读取图片像素，请尝试较小的图片。');
      }
      throw error;
    } finally {
      bitmap.close();
    }
  }

  function resize(image, width, height, quality = 'high') {
    if (image.width === width && image.height === height) return image;
    const source = surface(image.width, image.height);
    source.putImageData(image, 0, 0);
    const dest = surface(width, height);
    dest.imageSmoothingQuality = quality;
    dest.drawImage(source.canvas, 0, 0, width, height);
    source.canvas.width = 0;
    return dest.getImageData(0, 0, width, height);
  }

  function normalize(image, width, height) {
    checkSize(width, height);
    const reference = image.height * width;
    if (Math.abs(image.width * height - reference) * 100 > reference) {
      throw new Error('两张图片的宽高比相差超过 1%，请使用与原图构图一致的整图。');
    }
    return resize(image, width, height);
  }

  function translate(candidate, dx, dy) {
    if (!dx && !dy) return { image: candidate, coverage: null };
    const { width: w, height: h, data } = candidate;
    const image = new ImageData(w, h), coverage = new Uint8Array(w * h);
    const left = Math.max(0, dx), length = w - Math.abs(dx);
    const end = Math.min(h, h + dy);
    if (length > 0) {
      for (let y = Math.max(0, dy); y < end; y++) {
        const dst = y * w + left, src = dst - dy * w - dx;
        coverage.fill(255, dst, dst + length);
        image.data.set(data.subarray(src * 4, (src + length) * 4), dst * 4);
      }
    }
    return { image, coverage };
  }

  function transform(candidate, { dx = 0, dy = 0, scale = 1, angle = 0 } = {}) {
    if (![dx, dy, scale, angle].every(Number.isFinite) || scale <= 0) {
      throw new Error('请输入有效的位移、旋转角度和缩放比例。');
    }
    if (scale === 1 && !(angle % 360) && Number.isInteger(dx) && Number.isInteger(dy)) {
      return translate(candidate, dx, dy);
    }

    // Invert the center-based transform at each destination pixel center.
    // Bilinear samples use premultiplied weights to avoid transparent halos.
    const { width: w, height: h, data: src } = candidate;
    const image = new ImageData(w, h), coverage = new Uint8Array(w * h), dst = image.data;
    const radians = (angle % 360) * Math.PI / 180;
    const a = (angle % 90 ? Math.cos(radians) : Math.round(Math.cos(radians))) / scale;
    const b = (angle % 90 ? Math.sin(radians) : Math.round(Math.sin(radians))) / scale;
    const cx = (w - 1) / 2, cy = (h - 1) / 2;
    for (let y = 0, p = 0; y < h; y++) {
      const sx = cx - a * (cx + dx) + b * (y - cy - dy);
      const sy = cy + b * (cx + dx) + a * (y - cy - dy);
      for (let x = 0; x < w; x++, p++) {
        const u = sx + x * a, v = sy - x * b;
        if (u < -0.5 || u >= w - 0.5 || v < -0.5 || v >= h - 0.5) continue;
        coverage[p] = 255;
        const x0 = Math.max(0, Math.floor(u)), y0 = Math.max(0, Math.floor(v));
        const fx = Math.max(0, u - x0), fy = Math.max(0, v - y0);
        const i = (y0 * w + x0) * 4, j = x0 + 1 < w ? i + 4 : i;
        const k = y0 + 1 < h ? i + 4 * w : i, l = k + j - i;
        const w0 = (1 - fx) * (1 - fy) * src[i + 3], w1 = fx * (1 - fy) * src[j + 3];
        const w2 = (1 - fx) * fy * src[k + 3], w3 = fx * fy * src[l + 3];
        const alpha = w0 + w1 + w2 + w3;
        const out = p * 4;
        dst[out + 3] = alpha;
        if (!alpha) {
          const nearest = (fy < .5 ? i : k) + (fx < .5 ? 0 : j - i);
          dst[out] = src[nearest];
          dst[out + 1] = src[nearest + 1];
          dst[out + 2] = src[nearest + 2];
          continue;
        }
        const inv = 1 / alpha;
        dst[out] = (src[i]*w0 + src[j]*w1 + src[k]*w2 + src[l]*w3) * inv;
        dst[out+1] = (src[i+1]*w0 + src[j+1]*w1 + src[k+1]*w2 + src[l+1]*w3) * inv;
        dst[out+2] = (src[i+2]*w0 + src[j+2]*w1 + src[k+2]*w2 + src[l+2]*w3) * inv;
      }
    }
    return { image, coverage };
  }

  // Max-pool the selection so thin brush strokes survive downsampling.
  function shrinkMask(edit, w, h, width, height) {
    if (w === width && h === height) return edit;
    const out = new Uint8Array(width * height);
    for (let y = 0; y < h; y++) {
      const row = Math.floor(y * height / h) * width;
      for (let x = 0, i = y * w; x < w; x++, i++) {
        if (edit[i]) out[row + Math.floor(x * width / w)] = 255;
      }
    }
    return out;
  }

  // The preview's subpixel estimate may represent a perfect whole-pixel
  // translation. Snap only when full-resolution texture confirms a match.
  function refine(base, candidate, edit, result, ratio) {
    if (Math.abs(result.angle) > .15 || Math.abs(result.scale - 1) > .002) return result;
    const { width: w, height: h, data: a } = base, b = candidate.data;
    const ox = Math.round(result.dx), oy = Math.round(result.dy);
    const radius = Math.ceil(.6 * ratio), samples = [];
    const step = Math.max(1, Math.floor(Math.sqrt(w * h / 16000)));
    for (let y = Math.max(1, oy + radius); y < h + Math.min(0, oy - radius); y += step) {
      for (let x = Math.max(1, ox + radius); x < w + Math.min(0, ox - radius); x += step) {
        const p = y * w + x, i = 4 * p;
        if (edit[p] || !a[i+3]) continue;
        const gradient = Math.abs(a[i] - a[i-4]) + Math.abs(a[i+1] - a[i+1-w*4]);
        if (gradient > 15) samples.push(i);
      }
    }
    if (samples.length < 24) return result;
    let best = .8 * samples.length, winner = result;
    for (let dy = oy-radius; dy <= oy+radius; dy++) {
      for (let dx = ox-radius; dx <= ox+radius; dx++) {
        const offset = (dy*w + dx) * 4;
        let matches = 0;
        for (const i of samples) {
          const j = i - offset;
          if (a[i] === b[j] && a[i+1] === b[j+1] && a[i+2] === b[j+2] && a[i+3] === b[j+3]) matches++;
        }
        if (matches > best) {
          best = matches;
          winner = { ...result, dx, dy, scale: 1, angle: 0 };
        }
      }
    }
    return winner;
  }

  function runWorker(message) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(workerURL);
      worker.onmessage = e => { worker.terminate(); resolve(e.data); };
      worker.onerror = () => { worker.terminate(); reject(new Error('自动对齐失败，请手动对齐。')); };
      worker.postMessage(message);
    });
  }

  async function estimate(base, candidate, edit) {
    const { width: w, height: h } = base;
    if (candidate.width !== w || candidate.height !== h || edit.length !== w * h) {
      throw new Error('图片与蒙版的尺寸不一致。');
    }
    const ratio = Math.max(1, w / 960, h / 960);
    const width = Math.max(1, Math.round(w / ratio)), height = Math.max(1, Math.round(h / ratio));
    const result = await runWorker({
      base: resize(base, width, height),
      candidate: resize(candidate, width, height),
      edit: shrinkMask(edit, w, h, width, height)
    });
    if (!result.ok) return result;
    result.dx = Math.round(result.dx * w / width * 1000) / 1000;
    result.dy = Math.round(result.dy * h / height * 1000) / 1000;
    return refine(base, candidate, edit, result, ratio);
  }

  root.Imaging = {
    decode: file => readPixels(file, false),
    reference: file => readPixels(file, true),
    normalize, resize, transform, estimate
  };
})(globalThis);
