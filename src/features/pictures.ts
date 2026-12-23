// Pictures in downloaded stories (AO3 creators link to pictures on any host). When the user downloads
// a story, its pictures are saved too, so it reads the same offline: Documents/pictures/<story>/<hash of
// the address>.<type>. The saved chapters keep their links; the reader and the EPUB export use the
// file when there is one. Only on a download the user tapped, one picture at a time with a pause, and only
// from ordinary https addresses. Never for the background's quiet downloads.

import { Directory, File, Paths } from 'expo-file-system';
import { chapterStore } from '../db/kv';
import { imageMime } from '../import/build';
import type { StoryKey } from '../sources/keys';
import { libraryStore } from '../state/library';
import { settingsStore } from '../state/settings';

const ROOT = 'pictures';
export const MAX_PICTURE_BYTES = 5 * 1024 * 1024;
/** Per download, so a story made of pictures can't fill the phone. */
export const MAX_PICTURES = 300;
/** Between two pictures. */
const GAP_MS = 400;

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };
const MIMES = Object.entries(EXT);

const storyDir = (key: StoryKey) => new Directory(Paths.document, ROOT, key.replace(':', '_'));

const PICTURE_NAME = /^[0-9a-f]{16}\.(?:jpg|png|gif|webp)$/;

/** A story's saved pictures as files (for a backup). */
export function pictureFiles(key: StoryKey): { name: string; file: File }[] {
  try {
    const dir = storyDir(key);
    if (!dir.exists) return [];
    return dir
      .list()
      .filter((f): f is File => f instanceof File && PICTURE_NAME.test(f.name))
      .map((file) => ({ name: file.name, file }));
  } catch {
    return [];
  }
}

/** Puts a saved picture back (a restore); a name that isn't one of ours is ignored. */
export function putPicture(key: StoryKey, name: string, bytes: Uint8Array) {
  if (!PICTURE_NAME.test(name)) return;
  const f = new File(storyDir(key), name);
  if (f.exists) return;
  f.create({ intermediates: true });
  f.write(bytes);
}

const IMG_SRC = /<img\b[^>]*?\ssrc="(https?:\/\/[^"]+)"/gi;
const plain = (src: string) => src.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The web pictures a chapter shows, by the address its HTML has. */
export function webPictures(html: string): string[] {
  return [...new Set([...html.matchAll(IMG_SRC)].map((m) => plain(m[1])))];
}

/** Where to fetch a picture from: https, on a named public host. Undefined for anything else. */
export function pictureUrl(src: string): string | undefined {
  const m = src.trim().match(/^https?:\/\/([^/?#:@\s]+)(:443)?([/?#][^\s]*)?$/i);
  if (!m || !/^(?:[a-z0-9_-]+\.)+[a-z][a-z0-9-]*$/i.test(m[1]) || /\.(?:local|lan|internal|home|localhost)$/i.test(m[1])) return undefined;
  // AO3's own files go through its polite client or not at all.
  if (/\/cdn-cgi\//i.test(src) || /(?:^|\.)archiveofourown\.org$/i.test(m[1])) return undefined;
  return `https://${m[1]}${m[3] ?? '/'}`;
}

/** Two FNV-1a hashes of the address: the file's name. */
function nameOf(src: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000197) + i;
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

function find(dir: Directory, src: string): { file: File; mime: string } | undefined {
  const name = nameOf(src);
  for (const [mime, ext] of MIMES) {
    const file = new File(dir, `${name}.${ext}`);
    if (file.exists) return { file, mime };
  }
  return undefined;
}

export const picturesOn = () => settingsStore.get().sources.ao3?.savePictures !== false;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Saves the pictures of a story's saved chapters that aren't on the device yet. Returns how many
 * were saved and how many couldn't be (gone, too big, not a picture). `active` turning false stops it.
 */
export async function savePictures(key: StoryKey, active: () => boolean, gap = GAP_MS): Promise<{ saved: number; failed: number }> {
  const out = { saved: 0, failed: 0 };
  if (!picturesOn()) return out;
  const dir = storyDir(key);
  const tried = new Set<string>();
  for (const n of await chapterStore.list(key)) {
    const html = await chapterStore.get(key, n);
    if (!html?.includes('<img')) continue;
    for (const src of webPictures(html)) {
      if (!active()) return out;
      if (tried.has(src)) continue;
      tried.add(src);
      if (dir.exists && find(dir, src)) continue;
      const url = pictureUrl(src);
      if (!url || out.saved + out.failed >= MAX_PICTURES) {
        out.failed++;
        continue;
      }
      if (out.saved + out.failed) await pause(gap);
      if (await fetchPicture(dir, src, url)) out.saved++;
      else out.failed++;
    }
  }
  return out;
}

async function fetchPicture(dir: Directory, src: string, url: string): Promise<boolean> {
  const name = nameOf(src);
  let tmp: File | undefined;
  try {
    dir.create({ intermediates: true, idempotent: true });
    tmp = new File(dir, `${name}.part`);
    await File.downloadFileAsync(url, tmp, { idempotent: true });
    if (!tmp.exists || !tmp.size || tmp.size > MAX_PICTURE_BYTES) return false;
    const bytes = await tmp.bytes();
    // What the bytes are, whatever the host calls them (a "not found" page is no picture).
    const ext = EXT[imageMime(bytes) ?? ''];
    if (!ext) return false;
    const file = new File(dir, `${name}.${ext}`);
    file.create({ overwrite: true });
    file.write(bytes);
    return true;
  } catch {
    return false;
  } finally {
    try {
      if (tmp?.exists) tmp.delete();
    } catch {
      // Overwritten by the next try.
    }
  }
}

/** A saved picture's bytes (the EPUB export). */
export async function savedPicture(key: StoryKey, src: string): Promise<{ bytes: Uint8Array; mime: string } | undefined> {
  try {
    const hit = find(storyDir(key), src);
    return hit ? { bytes: await hit.file.bytes(), mime: hit.mime } : undefined;
  } catch {
    return undefined;
  }
}

/** Which of a chapter's web pictures are saved. */
export async function hasPictures(key: StoryKey, html: string): Promise<Set<string>> {
  const dir = storyDir(key);
  return new Set(/<img\b/i.test(html) && dir.exists ? webPictures(html).filter((src) => find(dir, src)) : []);
}

/** The saved pictures a chapter shows, as data: URIs by address, for the reader page. */
export async function savedPictures(key: StoryKey, html: string): Promise<Record<string, string> | undefined> {
  if (!/<img\b/i.test(html)) return undefined;
  const dir = storyDir(key);
  if (!dir.exists) return undefined;
  const out: Record<string, string> = {};
  for (const src of webPictures(html)) {
    try {
      const hit = find(dir, src);
      if (hit) out[src] = `data:${hit.mime};base64,${await hit.file.base64()}`;
    } catch {
      // Shown from the web instead.
    }
  }
  return out;
}

/** Swaps web pictures for other addresses (`to` undefined: left as it is). */
export function swapPictures(html: string, to: (src: string) => string | undefined): string {
  return html.replace(IMG_SRC, (tag, src: string) => {
    const next = to(plain(src));
    return next ? tag.slice(0, tag.length - src.length - 1) + next.replace(/"/g, '&quot;') + '"' : tag;
  });
}

export function removePictures(key: StoryKey) {
  try {
    const dir = storyDir(key);
    if (dir.exists) dir.delete();
  } catch {
    // The launch sweep gets it.
  }
}

/** At launch: folders of stories that aren't downloaded any more. */
export function sweepPictures() {
  try {
    const root = new Directory(Paths.document, ROOT);
    if (!root.exists) return;
    const { stories } = libraryStore.get();
    for (const d of root.list()) if (d instanceof Directory && !stories[d.name.replace('_', ':') as StoryKey]?.downloaded) d.delete();
  } catch {
    // Try again next launch.
  }
}

/** Bytes used by saved pictures. */
export function picturesBytes(): number {
  try {
    const root = new Directory(Paths.document, ROOT);
    return root.exists ? (root.size ?? 0) : 0;
  } catch {
    return 0;
  }
}
