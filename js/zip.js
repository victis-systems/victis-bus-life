// Bus Life: a small zip reader for GTFS files.
//
// The whole zip (compressed) is held in memory, which is fine: even big city
// timetables are tens of megabytes zipped. Each file inside is inflated in
// pieces and handed on as text pieces, so a 500 MB stop_times.txt never has to
// sit in memory at once. Uses fflate (MIT) for the inflating.
import { Inflate } from '../vendor/fflate.js';

export class ZipError extends Error {}

function u16(b, o) { return b[o] | (b[o + 1] << 8); }
function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000; }
function u64(b, o) { return u32(b, o) + u32(b, o + 4) * 0x100000000; }

// Lists the files in a zip: [{ name, base, method, csize, usize, offset }].
// `base` is the file name without any folders, lower-cased, so feeds that put
// their files inside a folder still work.
export function listZip(bytes) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  const n = bytes.length;
  if (n < 22) throw new ZipError('not-zip');
  // Find the end-of-central-directory record (it may be followed by a comment).
  let eocd = -1;
  const stop = Math.max(0, n - 22 - 0xffff);
  for (let i = n - 22; i >= stop; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('not-zip');
  let count = u16(bytes, eocd + 10);
  let cdSize = u32(bytes, eocd + 12);
  let cdOff = u32(bytes, eocd + 16);
  // Zip64: the real numbers live in another record.
  if (count === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff) {
    const loc = eocd - 20;
    if (loc >= 0 && u32(bytes, loc) === 0x07064b50) {
      const z = u64(bytes, loc + 8);
      if (z + 56 <= n && u32(bytes, z) === 0x06064b50) {
        count = u64(bytes, z + 32);
        cdSize = u64(bytes, z + 40);
        cdOff = u64(bytes, z + 48);
      }
    }
  }
  if (cdOff + cdSize > n) throw new ZipError('broken-zip');
  const files = [];
  let p = cdOff;
  for (let k = 0; k < count; k++) {
    if (p + 46 > n || u32(bytes, p) !== 0x02014b50) throw new ZipError('broken-zip');
    const flags = u16(bytes, p + 8);
    const method = u16(bytes, p + 10);
    let csize = u32(bytes, p + 20);
    let usize = u32(bytes, p + 24);
    const nameLen = u16(bytes, p + 28);
    const extraLen = u16(bytes, p + 30);
    const commentLen = u16(bytes, p + 32);
    let offset = u32(bytes, p + 42);
    const nameBytes = bytes.subarray(p + 46, p + 46 + nameLen);
    const name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'utf-8').decode(nameBytes);
    // Zip64 extra field holds the big sizes, in this order, only for the
    // fields that were set to 0xffffffff.
    let e = p + 46 + nameLen;
    const eEnd = e + extraLen;
    while (e + 4 <= eEnd) {
      const id = u16(bytes, e);
      const len = u16(bytes, e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (usize === 0xffffffff) { usize = u64(bytes, q); q += 8; }
        if (csize === 0xffffffff) { csize = u64(bytes, q); q += 8; }
        if (offset === 0xffffffff) { offset = u64(bytes, q); q += 8; }
      }
      e += 4 + len;
    }
    p = eEnd + commentLen;
    if (name.endsWith('/')) continue;
    if (flags & 0x1) { files.push({ name, base: baseName(name), encrypted: true, method, csize, usize, offset }); continue; }
    files.push({ name, base: baseName(name), method, csize, usize, offset });
  }
  return files;
}

function baseName(name) {
  const parts = name.split(/[\\/]/);
  return parts[parts.length - 1].toLowerCase();
}

// Where the file's compressed bytes start (after its local header).
function dataStart(bytes, f) {
  const o = f.offset;
  if (o + 30 > bytes.length || u32(bytes, o) !== 0x04034b50) throw new ZipError('broken-zip');
  return o + 30 + u16(bytes, o + 26) + u16(bytes, o + 28);
}

// Streams one file as text. onText(str) is called with pieces of text in
// order; onProgress(doneBytes, totalBytes) with the compressed bytes read.
// Text is decoded as UTF-8 (GTFS requires UTF-8) and a leading BOM is dropped.
export function readZipText(bytes, f, onText, onProgress) {
  if (f.encrypted) throw new ZipError('encrypted');
  if (f.method !== 0 && f.method !== 8) throw new ZipError('unsupported');
  const start = dataStart(bytes, f);
  const end = start + f.csize;
  if (end > bytes.length) throw new ZipError('broken-zip');
  const dec = new TextDecoder('utf-8');
  let first = true;
  const emit = (chunk, last) => {
    let s = dec.decode(chunk, { stream: !last });
    if (first && s.length) {
      if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
      first = false;
    }
    if (s.length) onText(s);
  };
  const STEP = 1 << 20;
  if (f.method === 0) {
    for (let p = start; p < end; p += STEP) {
      const q = Math.min(end, p + STEP);
      emit(bytes.subarray(p, q), false);
      if (onProgress) onProgress(q - start, f.csize);
    }
    emit(new Uint8Array(0), true);
    return;
  }
  const inf = new Inflate((chunk, last) => emit(chunk, false));
  // fflate marks its own errors with a numeric code: those mean damaged data.
  // Anything else came from onText and is passed on as it is.
  const push = (chunk, last) => {
    try { inf.push(chunk, last); } catch (e) { throw e && typeof e.code === 'number' ? new ZipError('broken-zip') : e; }
  };
  for (let p = start; p < end; p += STEP) {
    const q = Math.min(end, p + STEP);
    push(bytes.subarray(p, q), q === end);
    if (onProgress) onProgress(q - start, f.csize);
  }
  if (start === end) push(new Uint8Array(0), true);
  emit(new Uint8Array(0), true);
}
