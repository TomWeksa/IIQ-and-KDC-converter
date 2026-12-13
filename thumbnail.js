// IIQ and KDC contain a small TIFF RGB strip. Read only metadata and that strip.
async function readThumbnail(file) {
  try {
    if (!file || file.size < 20) return null;
    const header = new DataView(await file.slice(0, 20).arrayBuffer());
    const little = header.getUint16(0) === 0x4949;
    if ((!little && header.getUint16(0) !== 0x4d4d) || header.getUint16(2, little) !== 42) return null;

    // Both directories and the sample depths usually share one small window.
    const maxEntries = 256;
    let windowStart = 0, windowBytes = header.buffer;
    async function metadata(offset, length) {
      if (!(offset >= 8 && offset + length <= file.size)) return null;
      if (offset < windowStart || offset + length > windowStart + windowBytes.byteLength) {
        windowStart = offset;
        windowBytes = await file.slice(offset, offset + 8 + maxEntries * 16).arrayBuffer();
      }
      return new DataView(windowBytes, offset - windowStart, length);
    }

    async function directory(offset) {
      const head = await metadata(offset, 2);
      if (!head) return null;
      const count = head.getUint16(0, little);
      if (count > maxEntries) return null;
      const entries = await metadata(offset + 2, count * 12 + 4);
      if (!entries) return null;
      const tags = { next: entries.getUint32(count * 12, little) };
      for (let p = 0; p < count * 12; p += 12) {
        const tag = entries.getUint16(p, little);
        const type = entries.getUint16(p + 2, little);
        const n = entries.getUint32(p + 4, little);
        if (tag === 258 && type === 3 && n === 3) tags.depth = entries.getUint32(p + 8, little);
        if (n === 1 && (type === 3 || type === 4)) {
          tags[tag] = type === 3 ? entries.getUint16(p + 8, little) : entries.getUint32(p + 8, little);
        }
      }
      return tags;
    }

    async function isPreview(tags) {
      if (!tags) return false;
      const {256: w, 257: h, 259: compression = 1, 262: colour, 273: strip,
             277: channels, 279: bytes, 284: planar = 1} = tags;
      if (!(w > 0 && h > 0 && w <= 1024 && h <= 1024 && w * h <= 320000 &&
            compression === 1 && planar === 1 && colour === 2 && channels === 3 &&
            bytes === w * h * 3 && strip >= 8 && strip + bytes <= file.size)) return false;
      const depth = await metadata(tags.depth, 6);
      return depth && [0, 2, 4].every(p => depth.getUint16(p, little) === 8);
    }

    // Phase One's maker directory has an independent byte order and a four-way rotation.
    async function makerOrientation() {
      const marker = header.getUint32(8);
      const le = marker === 0x49494949;
      if ((!le && marker !== 0x4d4d4d4d) || (header.getUint32(12, le) >>> 8) !== 0x526177) return 1;
      const offset = 8 + header.getUint32(16, le);
      const head = await metadata(offset, 8);
      if (!head) return 1;
      const count = head.getUint32(0, le);
      if (!count || count > maxEntries) return 1;
      const entries = await metadata(offset + 8, count * 16);
      if (!entries) return 1;
      for (let p = 0; p < count * 16; p += 16) {
        if (entries.getUint32(p, le) === 0x100 && entries.getUint32(p + 8, le) === 4) {
          return [1, 6, 8, 3][entries.getUint32(p + 12, le) & 3];
        }
      }
      return 1;
    }

    const first = await directory(header.getUint32(4, little));
    if (!first) return null;
    const second = await directory(first.next);
    const image = await isPreview(second) ? second : await isPreview(first) ? first : null;
    if (!image) return null;
    const {256: w, 257: h, 273: strip, 279: bytes} = image;
    let orientation = image[274] || first[274];
    if (!(orientation >= 1 && orientation <= 8)) orientation = await makerOrientation();
    const rgb = new Uint8Array(await file.slice(strip, strip + bytes).arrayBuffer());
    if (rgb.length !== bytes) return null;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const pixels = ctx.createImageData(w, h);
    const data = pixels.data;
    for (let i = 0, j = 0; i < bytes; i += 3, j += 4) {
      data[j] = rgb[i];
      data[j + 1] = rgb[i + 1];
      data[j + 2] = rgb[i + 2];
      data[j + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    if (orientation === 1) return canvas.toDataURL('image/jpeg', 0.9);

    const transforms = {
      2: [-1, 0, 0, 1, w, 0], 3: [-1, 0, 0, -1, w, h], 4: [1, 0, 0, -1, 0, h],
      5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, h, 0],
      7: [0, -1, -1, 0, h, w], 8: [0, -1, 1, 0, 0, w]
    };
    const rotated = document.createElement('canvas');
    rotated.width = orientation >= 5 ? h : w;
    rotated.height = orientation >= 5 ? w : h;
    const target = rotated.getContext('2d');
    target.setTransform(...transforms[orientation]);
    target.drawImage(canvas, 0, 0);
    return rotated.toDataURL('image/jpeg', 0.9);
  } catch {
    // Missing thumbnails and unavailable files do not block conversion.
    return null;
  }
}
