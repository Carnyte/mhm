// Writes a zip file entry by entry, so a long book can be packed with pauses in between (fflate's
// zipSync compresses everything in one go and would freeze the screen). Deflate is fflate's; only
// the container is written here: plain local headers with sizes and checksums (no data
// descriptors, which some EPUB readers refuse), UTF-8 names, no zip64 (4 GB is far off).

import { deflateSync, strToU8 } from 'fflate';

const TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 1980-01-01 00:00: the same book always gives the same file. */
const DOS_DATE = 0x0021;

export class ZipWriter {
  private parts: Uint8Array[] = [];
  private central: Uint8Array[] = [];
  private size = 0;
  private names = new Set<string>();

  /** `store`: not compressed (an EPUB's mimetype; pictures, which are compressed already). */
  add(name: string, data: Uint8Array | string, store = false) {
    if (this.names.has(name)) throw new Error(`Twice in the file: ${name}`);
    this.names.add(name);
    const raw = typeof data === 'string' ? strToU8(data) : data;
    const packed = store ? raw : deflateSync(raw, { level: 6 });
    const path = strToU8(name);
    const crc = crc32(raw);
    const fields = (v: DataView, at: number) => {
      v.setUint16(at, 20, true); // version needed
      v.setUint16(at + 2, 0x0800, true); // UTF-8 name
      v.setUint16(at + 4, store ? 0 : 8, true);
      v.setUint16(at + 6, 0, true);
      v.setUint16(at + 8, DOS_DATE, true);
      v.setUint32(at + 10, crc, true);
      v.setUint32(at + 14, packed.length, true);
      v.setUint32(at + 18, raw.length, true);
      v.setUint16(at + 22, path.length, true);
    };
    const local = new Uint8Array(30 + path.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    fields(l, 4);
    local.set(path, 30);
    const entry = new Uint8Array(46 + path.length);
    const e = new DataView(entry.buffer);
    e.setUint32(0, 0x02014b50, true);
    e.setUint16(4, 20, true); // version made by
    fields(e, 6);
    e.setUint32(42, this.size, true);
    entry.set(path, 46);
    this.central.push(entry);
    this.parts.push(local, packed);
    this.size += local.length + packed.length;
  }

  finish(): Uint8Array {
    const dirSize = this.central.reduce((n, p) => n + p.length, 0);
    const end = new Uint8Array(22);
    const v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, this.central.length, true);
    v.setUint16(10, this.central.length, true);
    v.setUint32(12, dirSize, true);
    v.setUint32(16, this.size, true);
    const out = new Uint8Array(this.size + dirSize + end.length);
    let at = 0;
    for (const p of [...this.parts, ...this.central, end]) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}
