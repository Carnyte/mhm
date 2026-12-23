// Back up library and Restore as the user sees them: what goes in, progress, the share sheet only for a
// complete file (something missing is said first), a look into a backup before anything changes, the
// result, and the copy made for the screen deleted afterwards.

import { files, putFile, reset as resetFs } from './helpers/fakeFs';
import { chapterRows, mem } from './helpers/memoryKv';

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('expo-file-system', () => require('./helpers/fakeFs').fsModule());
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../src/components/Sheet', () => ({ toast: jest.fn(), showActions: jest.fn() }));
jest.mock('../src/components/ui', () => ({ ...jest.requireActual('../src/components/ui'), haptic: jest.fn() }));
jest.mock('expo-keep-awake', () => ({ activateKeepAwakeAsync: jest.fn(async () => {}), deactivateKeepAwake: jest.fn() }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => {}), isAvailableAsync: jest.fn(async () => true) }));
const mockParams: { current: Record<string, string> } = { current: {} };
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) },
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams.current,
}));

import { deactivateKeepAwake } from 'expo-keep-awake';
import { shareAsync } from 'expo-sharing';
import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import BackupScreen from '../src/app/backup';
import RestoreScreen from '../src/app/restore';
import { chapterStore } from '../src/db/kv';
import { handOff } from '../src/features/importHandoff';
import { backupNote } from '../src/state/lastBackup';
import { libraryStore, type LibraryStory } from '../src/state/library';

jest.setTimeout(30_000);

const PICKED = 'cache/DocumentPicker/library.ficshelf';
let tree: ReactTestRenderer;
const settle = async () => {
  for (let i = 0; i < 20; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
};
const show = async (el: ReactElement) => {
  await act(async () => {
    tree = create(el);
  });
  await settle();
};
const text = () => JSON.stringify(tree.toJSON());
const press = async (title: string) => {
  const b = tree.root.findAll((n) => typeof n.type !== 'string' && n.props.title === title && typeof n.props.onPress === 'function')[0];
  if (!b) throw new Error(`No button "${title}"`);
  await act(async () => b.props.onPress());
  await settle();
};

const EMPTY = { stories: {}, bookmarks: [], collections: [], authors: {}, drafts: [], searches: [] };
const local = {
  kind: 'txt', fileName: 'a.txt', importedAt: 1, size: 1, contentHash: 'md5:a', dir: 'imports/local_a', images: {},
};
const story = { key: 'local:a', source: 'local', remoteId: 'a', title: 'Paper Boats', summary: '', genres: [], chapters: 2, words: 9, stats: {}, complete: true, inLibrary: true, downloaded: true, downloadedChapters: [1, 2], addedAt: 1, local } as unknown as LibraryStory;

beforeEach(() => {
  resetFs();
  mem.clear();
  chapterRows.clear();
  jest.clearAllMocks();
  backupNote.set({});
  libraryStore.set({ ...EMPTY, stories: { 'local:a': story } });
  chapterRows.set('local:a#1', { html: '<p>One.</p>' });
  chapterRows.set('local:a#2', { html: '<p>Two.</p>' });
});
afterEach(() => act(async () => tree?.unmount()));

it('makes a backup, shares it, and restores it on an empty phone', async () => {
  await show(<BackupScreen />);
  await press('Make the backup');
  expect(text()).toContain('The backup is ready');
  expect(shareAsync).toHaveBeenCalledWith(expect.stringMatching(/^file:\/\/\/cache\/exports\/ficshelf-backup-.*\.ficshelf$/), expect.objectContaining({ UTI: 'com.ficshelf.backup' }));
  expect(deactivateKeepAwake).toHaveBeenCalled();
  const made = files.get([...files.keys()].find((f) => f.endsWith('.ficshelf'))!)!;
  await act(async () => tree.unmount());

  libraryStore.set(EMPTY);
  chapterRows.clear();
  putFile(PICKED, made);
  mockParams.current = { open: handOff([{ uri: `file:///${PICKED}`, name: 'library.ficshelf' }]) };
  await show(<RestoreScreen />);
  expect(text()).toContain('2 chapters, 1 of these stories not on this phone');
  expect(libraryStore.get().stories).toEqual({});
  await press('Restore');
  expect(text()).toContain('Your library is back');
  expect(libraryStore.get().stories['local:a']).toMatchObject({ title: 'Paper Boats', downloadedChapters: [1, 2] });
  expect(chapterRows.get('local:a#2')?.html).toBe('<p>Two.</p>');
  expect(files.has(PICKED)).toBe(false);
});

it('says what’s missing before the file is shared', async () => {
  const real = chapterStore.getRow;
  const spy = jest.spyOn(chapterStore, 'getRow').mockImplementation(async (k, n) => (n === 2 ? undefined : real(k, n)));
  await show(<BackupScreen />);
  await press('Make the backup');
  expect(text()).toContain('some of it is missing');
  expect(text()).toContain('“Paper Boats”, chapter 2');
  expect(shareAsync).not.toHaveBeenCalled();
  // Made, but it hasn't been anywhere yet: the reminder stays.
  expect(backupNote.get().at).toBeUndefined();
  await press('Save or share it');
  expect(backupNote.get().at).toBeGreaterThan(0);
  expect(shareAsync).toHaveBeenCalledTimes(1);
  spy.mockRestore();
});

it('leaving Restore without restoring changes nothing and deletes the copy; a link can’t name a file', async () => {
  putFile(PICKED, new Uint8Array(Buffer.from('{"app":"ficshelf","version":2,"exportedAt":1,"stories":[]}')));
  mockParams.current = { open: handOff([{ uri: `file:///${PICKED}`, name: 'x.json' }]) };
  await show(<RestoreScreen />);
  expect(text()).toContain('This file holds lists only');
  await act(async () => tree.unmount());
  expect(files.has(PICKED)).toBe(false);

  putFile('docs/SQLite/ficshelf.db', new Uint8Array([1]));
  mockParams.current = { open: 'file:///docs/SQLite/ficshelf.db' };
  await show(<RestoreScreen />);
  expect(text()).toContain('No backup to restore');
  expect(files.has('docs/SQLite/ficshelf.db')).toBe(true);
});

it('says why a file can’t be restored', async () => {
  putFile(PICKED, new Uint8Array(Buffer.from('hello')));
  mockParams.current = { open: handOff([{ uri: `file:///${PICKED}`, name: 'hello.txt' }]) };
  await show(<RestoreScreen />);
  expect(text()).toContain('This is not a FicShelf backup file.');
});
