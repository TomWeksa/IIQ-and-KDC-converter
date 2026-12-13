// PKWARE APPNOTE sections 4.3 and 4.5.3. The caller supplies unique flat filenames.
async function zipFiles(entries, onProgress, signal) {
    const max16 = 0xffff;
    const max32 = 0xffffffff;
    const chunkSize = 2 * 1024 * 1024;
    const encoder = new TextEncoder();
    const parts = [];
    const directory = [];
    const total = entries.reduce((sum, entry) => sum + entry.blob.size, 0);
    if (!Number.isSafeInteger(total)) throw new RangeError("The archive is too large.");

    function checkAbort() {
        if (signal?.aborted) {
            throw signal.reason ?? new DOMException("ZIP creation cancelled", "AbortError");
        }
    }

    checkAbort();
    onProgress?.(0);
    const table = new Uint32Array(256);
    for (let i = 0; i < table.length; i++) {
        let crc = i;
        for (let bit = 0; bit < 8; bit++) {
            crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
        }
        table[i] = crc;
    }

    let processed = 0;
    async function checksum(blob) {
        let crc = max32;
        for (let start = 0; start < blob.size; start += chunkSize) {
            checkAbort();
            const bytes = new Uint8Array(await blob.slice(start, start + chunkSize).arrayBuffer());
            checkAbort();
            for (let i = 0; i < bytes.length; i++) {
                crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 255];
            }
            processed += bytes.length;
            if (processed < total) onProgress?.(processed / total);
        }
        return (crc ^ max32) >>> 0;
    }

    const now = new Date();
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >>> 1);

    function fileHeader(central, name, size, crc, offset) {
        const fixed = central ? 46 : 30;
        const largeFile = size >= max32;
        const largeOffset = central && offset >= max32;
        // ZIP64 values occur only for fields marked with the 32-bit sentinel.
        const wideFields = largeFile ? [size, size] : [];
        if (largeOffset) wideFields.push(offset);
        const extra = wideFields.length ? 4 + 8 * wideFields.length : 0;
        const bytes = new Uint8Array(fixed + name.length + extra);
        const view = new DataView(bytes.buffer);
        view.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
        if (central) {
            view.setUint16(4, 45, true);
            view.setUint32(42, Math.min(offset, max32), true);
        }
        // The shared fields start two bytes later in the central directory.
        const base = central ? 6 : 4;
        view.setUint16(base, largeFile || offset >= max32 ? 45 : 20, true);
        view.setUint16(base + 2, 0x0800, true); // UTF-8. Compression remains zero (STORE).
        view.setUint16(base + 6, dosTime, true);
        view.setUint16(base + 8, dosDate, true);
        view.setUint32(base + 10, crc, true);
        view.setUint32(base + 14, Math.min(size, max32), true);
        view.setUint32(base + 18, Math.min(size, max32), true);
        view.setUint16(base + 22, name.length, true);
        view.setUint16(base + 24, extra, true);
        bytes.set(name, fixed);
        if (extra) {
            const start = fixed + name.length;
            view.setUint16(start, 1, true);
            view.setUint16(start + 2, extra - 4, true);
            wideFields.forEach((value, i) => view.setBigUint64(start + 4 + 8 * i, BigInt(value), true));
        }
        return bytes;
    }

    let offset = 0;
    let directorySize = 0;
    for (const entry of entries) {
        checkAbort();
        const name = encoder.encode(entry.name);
        if (!name.length || name.length > max16) throw new RangeError("Invalid ZIP filename length.");
        const blob = entry.blob;
        const crc = await checksum(blob);
        const local = fileHeader(false, name, blob.size, crc, offset);
        const central = fileHeader(true, name, blob.size, crc, offset);
        parts.push(local, blob);
        directory.push(central);
        offset += local.length + blob.size;
        directorySize += central.length;
    }

    checkAbort();
    const count = directory.length;
    const directoryEnd = offset + directorySize;
    if (!Number.isSafeInteger(directoryEnd + 98)) throw new RangeError("The archive is too large.");
    if (count >= max16 || directoryEnd >= max32) {
        const zip64 = new DataView(new ArrayBuffer(76));
        zip64.setUint32(0, 0x06064b50, true);
        zip64.setBigUint64(4, 44n, true);
        zip64.setUint16(12, 45, true);
        zip64.setUint16(14, 45, true);
        zip64.setBigUint64(24, BigInt(count), true);
        zip64.setBigUint64(32, BigInt(count), true);
        zip64.setBigUint64(40, BigInt(directorySize), true);
        zip64.setBigUint64(48, BigInt(offset), true);
        // Locator follows the 56-byte ZIP64 end record.
        zip64.setUint32(56, 0x07064b50, true);
        zip64.setBigUint64(64, BigInt(directoryEnd), true);
        zip64.setUint32(72, 1, true);
        directory.push(zip64.buffer);
    }

    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, Math.min(count, max16), true);
    end.setUint16(10, Math.min(count, max16), true);
    end.setUint32(12, Math.min(directorySize, max32), true);
    end.setUint32(16, Math.min(offset, max32), true);
    const archive = new Blob(parts.concat(directory, end.buffer), { type: "application/zip" });
    onProgress?.(1);
    checkAbort();
    return archive;
}
