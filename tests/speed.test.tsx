// What keeps the app light: the reader's place is written now and then (never lost), a screen that fails doesn't take the app
// along, FanFiction.net's hidden browser is there only when it's wanted, and pages remembered have a limit.

jest.mock('@expo/vector-icons/Ionicons', () => () => null);
jest.mock('expo-router', () => ({ router: { back: jest.fn(), canGoBack: () => true, replace: jest.fn() } }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());

import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ScreenGuard } from '../src/components/ScreenGuard';
import { PlaceKeeper } from '../src/features/placeKeeper';
import { MAX_CACHED, peekCache, useQuery } from '../src/hooks/useQuery';
import { bridge } from '../src/net/bridge';

describe('the reader’s place', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('is written at once, then every few seconds, the newest one', () => {
    const wrote: number[] = [];
    const k = new PlaceKeeper(4000);
    for (let i = 0; i < 100; i++) {
      k.moved(() => wrote.push(i));
      jest.advanceTimersByTime(100);
    }
    jest.advanceTimersByTime(4000);
    expect(wrote).toEqual([0, 39, 79, 99]);
  });

  it('waits for nothing at a chapter’s end or when the app leaves, and never comes after its chapter was left', () => {
    const wrote: string[] = [];
    const k = new PlaceKeeper(4000);
    k.moved(() => wrote.push('a'));
    k.moved(() => wrote.push('b'));
    k.flush();
    k.moved(() => wrote.push('end'), true);
    k.moved(() => wrote.push('old chapter'));
    k.drop();
    jest.advanceTimersByTime(10_000);
    expect(wrote).toEqual(['a', 'b', 'end']);
  });
});

describe('a screen that fails', () => {
  it('says so, and is there again after Try again', () => {
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    let broken = true;
    const Screen = () => {
      if (broken) throw new Error('bad cover');
      return <Text>fine</Text>;
    };
    let tree!: ReactTestRenderer;
    act(() => void (tree = create(<ScreenGuard><Screen /></ScreenGuard>)));
    expect(JSON.stringify(tree.toJSON())).toContain('bad cover');
    broken = false;
    act(() => tree.root.findAll((n) => n.props.accessibilityLabel === 'Try again' && !!n.props.onPress)[0].props.onPress());
    expect(JSON.stringify(tree.toJSON())).toContain('fine');
    act(() => tree.unmount());
    quiet.mockRestore();
  });
});

describe('FanFiction.net’s hidden browser', () => {
  it('comes with the first request, goes when memory is short, never while it’s in use, and comes back', async () => {
    const heard: boolean[] = [];
    bridge.onWanted(() => heard.push(bridge.wanted));
    const sent: string[] = [];
    bridge.attach({ send: (id) => void sent.push(id), reload: () => {}, setVisible: () => {} });
    expect(bridge.wanted).toBe(false);
    const first = bridge.request('/a');
    expect(heard).toEqual([true]);
    bridge.onPageReady({ challenge: false, cookies: 'funn=me' });
    bridge.rest();
    expect(bridge.wanted).toBe(true);
    bridge.onResponse(sent[0], { status: 200, body: 'x', url: '' } as never);
    await first;
    bridge.rest();
    expect(heard).toEqual([true, false]);
    expect(bridge.username).toBe('me');
    const second = bridge.request('/b');
    expect(heard).toEqual([true, false, true]);
    expect(sent).toHaveLength(1);
    bridge.onPageReady({ challenge: false });
    bridge.onResponse(sent[1], { status: 200, body: 'y', url: '' } as never);
    expect((await second).body).toBe('y');
  });
});

describe('pages remembered', () => {
  it('have a limit; the oldest goes first', async () => {
    const One = ({ k }: { k: string }) => {
      useQuery(k, async () => k);
      return null;
    };
    for (let i = 0; i <= MAX_CACHED; i++) {
      let tree!: ReactTestRenderer;
      await act(async () => void (tree = create(<One k={`page:${i}`} />)));
      act(() => tree.unmount());
    }
    expect(peekCache('page:0')).toBeUndefined();
    expect(peekCache(`page:${MAX_CACHED}`)).toBe(`page:${MAX_CACHED}`);
  });
});
