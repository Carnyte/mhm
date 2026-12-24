// What's new 6 (full backup, search inside stories, stats, Find on another site): shown once to anyone who hasn't seen it, a backup
// one tap away; older news (the look, with Classic right there) only for those who missed it.

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../src/components/ui', () => ({ ...jest.requireActual('../src/components/ui'), haptic: jest.fn() }));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn() } }));

import { router } from 'expo-router';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { WHATS_NEW_VERSION, WhatsNewSheet } from '../src/components/WhatsNewSheet';
import { lookOf, settingsStore, updateSettings } from '../src/state/settings';

let tree: ReactTestRenderer;
const texts = () => tree.root.findAllByType(Text).map((t) => [t.props.children].flat().join(''));
const press = (label: string) => {
  const hit = tree.root.findAll((n) => !!n.props.onPress && typeof n.type !== 'string' && n.findAllByType(Text).some((t) => [t.props.children].flat().join('') === label))[0];
  if (!hit) throw new Error(`nothing labelled ${label}`);
  act(() => hit.props.onPress());
};
afterEach(() => act(() => tree.unmount()));

const show = (seen: number) => {
  act(() => updateSettings({ whatsNewSeen: seen, look: undefined }));
  act(() => {
    tree = create(<WhatsNewSheet />);
  });
};

it('tells someone who saw version 5 what came since, once, and offers the backup', () => {
  show(5);
  expect(WHATS_NEW_VERSION).toBe(7);
  expect(texts().join()).toContain('Search inside stories');
  expect(texts()).not.toContain('A calmer FicShelf');
  press('Back up now');
  expect(router.push).toHaveBeenCalledWith('/backup');
  expect(settingsStore.get().whatsNewSeen).toBe(7);
  expect(tree.toJSON()).toBeNull();
});

it('tells someone who saw version 4 about the new look and lets them keep Classic', () => {
  act(() => updateSettings({ whatsNewSeen: 4, look: undefined }));
  act(() => {
    tree = create(<WhatsNewSheet />);
  });
  expect(texts()).toEqual(expect.arrayContaining(['A calmer FicShelf', 'Look', 'Kindle-style', 'Classic', 'Start reading']));
  expect(texts()).not.toContain('Clip a whole story, in the background');
  expect(lookOf()).toBe('kindle');
  press('Classic');
  expect(lookOf()).toBe('classic');
  press('Start reading');
  expect(settingsStore.get().whatsNewSeen).toBe(7);
  expect(tree.toJSON()).toBeNull();
});

it('tells someone who saw version 6 only about clipping', () => {
  show(6);
  expect(texts()).toContain('Clipping that keeps going');
  expect(texts()).not.toContain('Keep it, find it, count it');
  press('Clip a whole story');
  expect(router.push).toHaveBeenCalledWith({ pathname: '/open', params: { clip: '1' } });
});

it('adds the clipping news for someone who missed it', () => {
  act(() => updateSettings({ whatsNewSeen: 3 }));
  act(() => {
    tree = create(<WhatsNewSheet />);
  });
  expect(texts()).toEqual(expect.arrayContaining(['A calmer FicShelf', 'Clip a whole story, in the background']));
});
