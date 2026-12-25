// Cover / avatar images. fanfiction.net serves its own from behind Cloudflare, so those (its
// relative /image/… paths) are fetched through the bridge as base64 and cached in memory (LRU) for
// the session. Everything else loads directly: other sites' and CDN https URLs, files on the device
// (file:, and imported stories' covers named `ficshelf-doc:<path>`) and inline data: images.

import { useEffect, useState } from 'react';
import { DOC_PREFIX, docUri } from '../utils/docFiles';
import { bridge } from './bridge';

/**
 * An image on the device: its URI as is (file:, data:), or the file an imported story's
 * `ficshelf-doc:` cover names (null when that isn't a path the app wrote). Undefined for images
 * that have to be loaded.
 */
function deviceUri(path: string): string | null | undefined {
  if (/^(?:file|data):/i.test(path)) return path;
  if (path.startsWith(DOC_PREFIX)) return docUri(path);
  return undefined;
}

/** The most the cache holds, in characters of base64: a cover is 10 to 100 thousand. */
export const MAX_IMAGE_CHARS = 16_000_000;
const MAX = 400;
let held = 0;
const cache = new Map<string, string | null>();
const pending = new Map<string, Promise<string | null>>();
let active = 0;
const queue: (() => void)[] = [];

function forget(path: string) {
  held -= cache.get(path)?.length ?? 0;
  cache.delete(path);
}

/** Keeps an image, the last used last; the ones not used for longest go when it gets too much. */
function remember(path: string, uri: string | null) {
  forget(path);
  cache.set(path, uri);
  held += uri?.length ?? 0;
  while (cache.size > 1 && (cache.size > MAX || held > MAX_IMAGE_CHARS)) forget(cache.keys().next().value!);
}

function slot(): Promise<void> {
  if (active < 3) {
    active++;
    return Promise.resolve();
  }
  return new Promise((r) => queue.push(() => (active++, r())));
}

function release() {
  active--;
  queue.shift()?.();
}

/**
 * The URI an image loads from directly, or null when it has to come through the FanFiction.net
 * bridge (its relative paths and www.fanfiction.net URLs, which sit behind Cloudflare).
 */
export function directImageUri(path: string): string | null {
  const device = deviceUri(path);
  if (device !== undefined) return device;
  if (path.startsWith('//')) return 'https:' + path;
  // Static CDN images (ff77.b-cdn.net) and other sites' images.
  if (/^https?:\/\/(?!www\.fanfiction\.net)/.test(path)) return path;
  return null;
}

export function loadImage(path: string): Promise<string | null> {
  // Files and inline images need no loading (and aren't worth a cache entry).
  const device = deviceUri(path);
  if (device !== undefined) return Promise.resolve(device);
  if (cache.has(path)) {
    const uri = cache.get(path)!;
    remember(path, uri);
    return Promise.resolve(uri);
  }
  let p = pending.get(path);
  if (!p) {
    p = (async () => {
      const direct = directImageUri(path);
      if (direct) return direct;
      await slot();
      try {
        return await bridge.dataUri(path);
      } finally {
        release();
      }
    })().then((uri) => {
      remember(path, uri);
      pending.delete(path);
      return uri;
    });
    pending.set(path, p);
  }
  return p;
}

export function useImage(path: string | undefined): string | null | undefined {
  // undefined = loading, null = no image.
  // Kept by the screen that shows it too: one dropped from the cache stays on screen.
  const [loaded, setLoaded] = useState<{ path?: string; uri: string | null } | undefined>(() => (path && cache.has(path) ? { path, uri: cache.get(path)! } : undefined));
  const device = path ? deviceUri(path) : undefined;
  const local = device !== undefined;
  const have = loaded?.path === path;
  useEffect(() => {
    if (!path || local) return;
    if (have) {
      if (cache.has(path)) remember(path, cache.get(path)!); // in use
      return;
    }
    let alive = true;
    loadImage(path).then((uri) => {
      if (alive) setLoaded({ path, uri });
    });
    return () => {
      alive = false;
    };
  }, [path, local, have]);
  if (!path) return null;
  if (local) return device;
  return loaded?.path === path ? loaded.uri : cache.get(path);
}

export function clearImageCache() {
  cache.clear();
  held = 0;
}

export function imageCacheSize(): number {
  return held;
}
