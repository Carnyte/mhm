// Writes a zip file entry by entry, so a long book can be packed with pauses in between (fflate's
// zipSync compresses everything in one go and would freeze the screen). Deflate is fflate's; only
// the container is written here: plain local headers with sizes and checksums (no data
// descriptors, which some EPUB readers refuse), UTF-8 names, no zip64 (4 GB is far off; an archive
// that would need it is refused, never written wrong).
//
// Given a `sink`, the bytes go there as they come (a backup, written straight to disk) and are never all
// in memory.

import { Deflate, deflateSync, strToU8 } from 'fflate';

const TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** `before`: the checksum of what came before `b`, to go on from. */
export function crc32(b: Uint8Array, before = 0): number {
  let c = (before ^ 0xffffffff) >>> 0;
  for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Bytes worked on between two pauses. */
const SLICE = 512 * 1024;

/** crc32 of something big, with pauses. */
export async function crc32Async(b: Uint8Array, pause: () => Promise<void>): Promise<number> {
  let crc = 0;
  for (let i = 0; i < b.length; i += SLICE) {
    if (i) await pause();
    crc = crc32(b.subarray(i, i + SLICE), crc);
  }
  return crc;
}

async function deflateAsync(b: Uint8Array, level: 1 | 6, pause: () => Promise<void>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const d = new Deflate({ level }, (chunk) => void parts.push(chunk));
  for (let i = 0; i < b.length; i += SLICE) {
    if (i) await pause();
    d.push(b.subarray(i, i + SLICE), i + SLICE >= b.length);
  }
  return joined(parts);
}

function joined(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** What a zip without zip64 can hold. */
const MAX_ENTRIES = 0xfffe;
const MAX_SIZE = 0xfffffffe;

/** 1980-01-01 00:00: the same book always gives the same file. */
const DOS_DATE = 0x0021;

export class ZipWriter {
  private parts: Uint8Array[] = [];
  private central: Uint8Array[] = [];
  private size = 0;
  private names = new Set<string>();

  /** `level` 1 packs text in two thirds of the time, for a file about a twentieth bigger. */
  constructor(
    private sink?: (bytes: Uint8Array) => void,
    private level: 1 | 6 = 6,
  ) {}

  /** Bytes written so far. */
  get length() {
    return this.size;
  }

  private write(bytes: Uint8Array) {
    if (this.sink) this.sink(bytes);
    else this.parts.push(bytes);
    this.size += bytes.length;
  }

  /** `store`: not compressed (an EPUB's mimetype; pictures, which are compressed already). */
  add(name: string, data: Uint8Array | string, store = false) {
    const raw = typeof data === 'string' ? strToU8(data) : data;
    this.put(name, raw, store ? raw : deflateSync(raw, { level: this.level }), store, crc32(raw));
  }

  /** `add` for something that may be big: lets the screen draw meanwhile. */
  async addAsync(name: string, data: Uint8Array | string, store: boolean, pause: () => Promise<void>) {
    const raw = typeof data === 'string' ? strToU8(data) : data;
    const crc = await crc32Async(raw, pause);
    this.put(name, raw, store || !raw.length ? raw : await deflateAsync(raw, this.level, pause), store || !raw.length, crc);
  }

  private put(name: string, raw: Uint8Array, packed: Uint8Array, store: boolean, crc: number) {
    if (this.names.has(name)) throw new Error(`Twice in the file: ${name}`);
    this.names.add(name);
    const path = strToU8(name);
    if (this.central.length >= MAX_ENTRIES || this.size + packed.length + path.length + 30 > MAX_SIZE) throw new Error('This is too much for one file (over 4 GB or 65,000 parts).');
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
    this.write(local);
    this.write(packed);
  }

  /** The whole file (nothing when it went to a `sink`). */
  finish(): Uint8Array {
    const dir = joined(this.central);
    const end = new Uint8Array(22);
    const v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, this.central.length, true);
    v.setUint16(10, this.central.length, true);
    v.setUint32(12, dir.length, true);
    v.setUint32(16, this.size, true);
    this.write(dir);
    this.write(end);
    return joined(this.parts);
  }
}
