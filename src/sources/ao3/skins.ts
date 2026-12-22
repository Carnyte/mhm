// Creators' styles for their works ("work skins"), and which of them the user has switched on. Seen
// on every work page fetched; written down (kv `skin:ao3:<work id>`) only when switched on or with a
// download, so they work offline.

import { kv } from '../../db/kv';
import { creatorCss } from '../../reader/creatorStyle';
import { siteChanges } from '../changes';

export interface Ao3Skin {
  /** Made safe for the reader (creatorCss). */
  css: string;
  on: boolean;
}

const KEY = (id: string) => `skin:ao3:${id}`;
/** By work id; null: looked for, and there's none. */
const known = new Map<string, Ao3Skin | null>();

function stored(id: string): Ao3Skin | null {
  try {
    const s = kv.getSync<Partial<Ao3Skin>>(KEY(id));
    // Cleaned again: what's stored was cleaned by the version that wrote it.
    const css = typeof s?.css === 'string' ? creatorCss(s.css) : '';
    return css ? { css, on: s?.on === true } : null;
  } catch {
    return null;
  }
}

export function skinOf(id: string): Ao3Skin | null {
  let s = known.get(id);
  if (s === undefined) {
    s = stored(id);
    known.set(id, s);
    while (known.size > 50) known.delete(known.keys().next().value as string);
  }
  return s;
}

const write = (id: string, s: Ao3Skin) => kv.set(KEY(id), s).catch(() => {});

/** A work page showed this style (none: the page had none, which says nothing if AO3 hides skins for the user). */
export function noteSkin(id: string, raw: string | undefined) {
  const css = raw ? creatorCss(raw) : '';
  if (!css) return;
  const was = skinOf(id);
  if (was?.css === css) return;
  const next = { css, on: !!was?.on };
  known.set(id, next);
  // Kept already: the creator changed it.
  if (stored(id)) write(id, next);
}

export function setSkinOn(id: string, on: boolean) {
  const s = skinOf(id);
  if (!s) return;
  const next = { ...s, on };
  known.set(id, next);
  write(id, next);
  siteChanges.set((n) => n + 1);
}

/** With a download: the style is there offline too. */
export function keepSkin(id: string) {
  const s = skinOf(id);
  if (s) write(id, s);
}

/** The download was removed: a style the user has on stays, as their choice does. */
export function dropSkin(id: string) {
  if (!skinOf(id)?.on) kv.delete(KEY(id)).catch(() => {});
}

export function forgetSkins() {
  known.clear();
}
