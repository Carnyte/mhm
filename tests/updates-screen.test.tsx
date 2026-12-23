// New chapters are listed under the day each story was updated, newest first.

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../src/audio/player', () => ({ stop: jest.fn(), forgetListenPosition: jest.fn(), start: jest.fn() }));
jest.mock('../src/features/updates', () => ({ checkForUpdates: jest.fn(), storiesToCheck: () => [], useCheckState: () => ({ running: false, done: 0, total: 0 }) }));
jest.mock('../src/components/StoryCard', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Text } = require('react-native');
  return { StoryCard: ({ story }: { story: { title: string } }) => <Text>{story.title}</Text> };
});
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, Stack: { Screen: () => null } }));

import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import UpdatesScreen from '../src/app/(tabs)/updates';
import { libraryStore } from '../src/state/library';
import { byDay, dayLabel } from '../src/utils/format';

const NOW = new Date(2026, 11, 23, 9, 0).getTime();
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime() / 1000;

it('names days by the calendar, not by hours', () => {
  expect(dayLabel(at(2026, 12, 23, 0), NOW)).toBe('Today');
  expect(dayLabel(at(2026, 12, 24, 2), NOW)).toBe('Today');
  expect(dayLabel(at(2026, 12, 22, 23), NOW)).toBe('Yesterday');
  expect(dayLabel(at(2026, 12, 17), NOW)).toBe('Thursday');
  expect(dayLabel(at(2026, 12, 16), NOW)).toBe('Dec 16');
  expect(dayLabel(at(2025, 12, 23), NOW)).toBe('Dec 23, 2025');
  expect(dayLabel(undefined, NOW)).toBe('Earlier');
  expect(byDay([3, 2, 1], (n) => at(2026, 12, 20 + n, 8), NOW).map((g) => [g.title, g.data])).toEqual([['Today', [3]], ['Yesterday', [2]], ['Monday', [1]]]);
});

it('groups the list under them', () => {
  const now = Date.now() / 1000;
  const story = (id: string, updated?: number) => ({ key: `ao3:${id}`, source: 'ao3', remoteId: id, title: `S${id}`, summary: '', genres: [], chapters: 3, knownChapters: 1, words: 1, stats: {}, complete: false, inLibrary: true, addedAt: 1, updated });
  libraryStore.set((st) => ({ ...st, stories: { 'ao3:1': story('1'), 'ao3:2': story('2', now), 'ao3:3': story('3', now - 400 * 86400), 'ao3:4': story('4', now) } as never }));
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<UpdatesScreen />);
  });
  const shown = tree.root.findAllByType(Text).map((t) => [t.props.children].flat().join('')).filter((t) => /^(S\d|Today|Earlier|\w{3} \d+, \d{4})$/.test(t));
  expect(shown).toEqual(['Today', 'S2', 'S4', expect.stringMatching(/, \d{4}$/), 'S3', 'Earlier', 'S1']);
  act(() => tree.unmount());
});
