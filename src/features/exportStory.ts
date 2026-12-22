// "Export as EPUB": a story on this device (imported, clipped or downloaded) as a file for Books,
// a Kindle or a backup, handed to the share sheet. Only what's saved here goes in: nothing is asked
// of a site, and a download with chapters missing says so first.

import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { showActions, toast } from '../components/Sheet';
import { languageCode } from '../audio/voices';
import { chapterStore } from '../db/kv';
import { writeEpub, type EpubPicture, type EpubStory } from '../import/exportEpub';
import { SOURCE_NAMES, splitKey, type StoryKey } from '../sources/keys';
import { infoFromLibrary } from '../sources/meta';
import { sourceOf } from '../sources/registry';
import { libraryStore, type LibraryStory } from '../state/library';
import { errorMessage, formatDate, formatFull } from '../utils/format';
import { downloadStory } from './downloads';
import { importedCover, importedPicture } from './importFiles';
import { hasPictures, savedPicture, swapPictures } from './pictures';

/** Whether a story has text on this device to export. */
export const canExport = (s: LibraryStory | undefined): boolean => !!s && (s.source === 'local' || !!s.downloaded);

/** "1–9, 11" */
export function ranges(nums: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < nums.length; ) {
    let j = i;
    while (nums[j + 1] === nums[j] + 1) j++;
    out.push(j > i ? `${nums[i]}–${nums[j]}` : String(nums[i]));
    i = j + 1;
  }
  return out.join(', ');
}

/** What the book says about the story: its title page and metadata. */
export function epubStory(s: LibraryStory, saved: number[], cover?: EpubPicture): EpubStory {
  const site = splitKey(s.key).source;
  const url = site === 'local' ? s.local?.sourceUrl : sourceOf(s.key).webUrl(s.remoteId);
  return {
    id: s.key,
    title: s.title,
    authors: [s.author?.name, ...(s.coAuthors ?? []).map((a) => a.name)].filter((n): n is string => !!n),
    summary: s.summary,
    language: s.language ? languageCode(s.language) : undefined,
    sourceUrl: url,
    siteName: site === 'local' ? (s.local?.clip?.site ?? undefined) : SOURCE_NAMES[site],
    facts: [
      s.fandom ? `Fandom: ${s.fandom}` : '',
      s.rating ? `Rating: ${s.rating}` : '',
      `${s.complete ? 'Complete' : 'In progress'} · ${formatFull(s.words)} words`,
      saved.length < s.chapters ? `Chapters ${ranges(saved)} of ${s.chapters}` : '',
      `Saved from FicShelf on ${formatDate(Date.now() / 1000)}`,
    ].filter(Boolean),
    tags: (s.tags ?? []).filter((t) => t.kind !== 'rating' && t.kind !== 'warning').map((t) => t.label),
    modified: (s.updated ?? s.published ?? Math.round((s.addedAt ?? Date.now()) / 1000)) * 1000,
    cover,
  };
}

/** Numbers of web pictures start here (an imported book never has this many). */
const WEB_FROM = 500_000;

/** Points the web pictures that are on the device at their files; the others stay links. */
async function withSaved(key: StoryKey, html: string, numberOf: (src: string) => number): Promise<string> {
  const here = await hasPictures(key, html);
  return here.size ? swapPictures(html, (src) => (here.has(src) ? `ficshelf-img:${numberOf(src)}` : undefined)) : html;
}

/** The story's EPUB as bytes, from the chapters saved on this device (`saved`, in order). */
export async function makeEpub(key: StoryKey, saved: number[]): Promise<Uint8Array> {
  const s = libraryStore.get().stories[key];
  if (!s || !saved.length) throw new Error('There’s no text of this story on this device to export.');
  const titles = infoFromLibrary(s).chapterList;
  // Web pictures saved with the download go in like a book's own, numbered after any of those.
  const web: string[] = [];
  const numberOf = (src: string) => (web.includes(src) ? web.indexOf(src) : web.push(src) - 1) + WEB_FROM;
  return writeEpub(
    epubStory(s, saved, await importedCover(s)),
    saved.length,
    async (i) => {
      const html = await chapterStore.get(key, saved[i]);
      // Listed as saved a moment ago: better no file than one with a chapter silently missing.
      if (!html) throw new Error(`Chapter ${saved[i]} couldn’t be read. Try again.`);
      return { title: titles.find((c) => c.number === saved[i])?.title || `Chapter ${saved[i]}`, html: await withSaved(key, html, numberOf) };
    },
    {
      picture: (n) => (n >= WEB_FROM ? savedPicture(key, web[n - WEB_FROM]) : importedPicture(key, n)),
      // Lets the screen draw between chapters.
      onChapter: () => new Promise((r) => setTimeout(r, 0)),
    },
  );
}

/** A file name any system takes: the story's title without the characters that aren't allowed. */
export function exportName(title: string): string {
  const name = [...title.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, 80).join('').replace(/^\.+|[. ]+$/g, '');
  return `${name || 'Story'}.epub`;
}

let busy = false;

async function share(key: StoryKey, saved: number[]) {
  if (busy) return toast('Still making the last EPUB…');
  busy = true;
  toast('Making the EPUB…');
  try {
    const bytes = await makeEpub(key, saved);
    const file = new File(Paths.cache, 'exports', exportName(libraryStore.get().stories[key]?.title ?? ''));
    file.create({ intermediates: true, overwrite: true });
    file.write(bytes);
    if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing isn’t available here.');
    await Sharing.shareAsync(file.uri, { mimeType: 'application/epub+zip', dialogTitle: 'Save EPUB', UTI: 'org.idpf.epub-container' });
  } catch (e) {
    toast(`Couldn’t make the EPUB: ${errorMessage(e)}`, 'error');
  } finally {
    busy = false;
  }
}

/** Exports a story, asking first when only part of it is on the device. */
export async function exportStory(key: StoryKey) {
  const s = libraryStore.get().stories[key];
  if (!s) return;
  const saved = await chapterStore.list(key);
  if (saved.length >= s.chapters || s.source === 'local') return share(key, saved);
  const missing = s.chapters - saved.length;
  showActions(
    [
      { label: 'Download the rest first', icon: 'cloud-download-outline', onPress: () => downloadStory(s) },
      ...(saved.length ? [{ label: `Export ${saved.length} of ${s.chapters} chapters`, icon: 'document-outline' as const, onPress: () => setTimeout(() => share(key, saved), 350) }] : []),
    ],
    'Some chapters aren’t downloaded',
    `${missing} chapter${missing === 1 ? ' isn’t' : 's aren’t'} on this device yet, so ${missing === 1 ? 'it' : 'they'} can’t be in the file.`,
  );
}
