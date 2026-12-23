// What the real clipping test writes down inside the test copy of the app, for run.mjs to fetch from the
// simulator: the pages' text, what happened, the saved chapters. Only in that copy, which is deleted after.

import { Directory, File, Paths } from 'expo-file-system';

const dir = () => new Directory(Paths.document, 'realclip');

export function writeJson(name: string, value: unknown) {
  const d = dir();
  if (!d.exists) d.create({ intermediates: true });
  const f = new File(d, name);
  if (!f.exists) f.create();
  f.write(JSON.stringify(value));
}

/** What run.mjs asked for (Documents/realclip.json), if this is a test launch. */
export async function readConfig(): Promise<Record<string, unknown> | undefined> {
  const f = new File(Paths.document, 'realclip.json');
  return f.exists ? JSON.parse(await f.text()) : undefined;
}

const events: Record<string, unknown>[] = [];
export function note(what: string, more: Record<string, unknown> = {}) {
  events.push({ at: Date.now(), what, ...more });
  writeJson('events.json', events);
}

let pages = 0;
export const writePage = (page: unknown) => writeJson(`page-${++pages}.json`, page);

/** Asked before every press of Next and every scroll on: a step that has its chapters never lets it through. */
export const gate: { check?: (scrolled: () => Promise<void>) => Promise<void> } = {};
