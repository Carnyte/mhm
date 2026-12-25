// The list a choice is made from: thousands of chapters without drawing them all.

jest.mock('@expo/vector-icons/Ionicons', () => () => null);
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { pickOption, SheetHost } from '../src/components/Sheet';

it('draws the rows near the screen only, and picks the one tapped', () => {
  let tree!: ReactTestRenderer;
  act(() => void (tree = create(<SheetHost />)));
  const picked: number[] = [];
  act(() => pickOption('Chapters', Array.from({ length: 3000 }, (_, i) => ({ value: i + 1, label: `Chapter ${i + 1}` })), 2, (n) => picked.push(n)));
  const rows = tree.root.findAll((n) => n.props.accessibilityState?.selected != null && !!n.props.onPress && typeof n.type !== 'string');
  expect(rows.length).toBeGreaterThan(5);
  expect(rows.length).toBeLessThan(100);
  act(() => rows[2].props.onPress());
  expect(picked).toEqual([3]);
  act(() => tree.unmount());
});
