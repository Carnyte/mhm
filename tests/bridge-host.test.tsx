// FanFiction.net's hidden browser on screen (or not): there when something asked for it, whoever asked first, a new one
// after memory was short, and none for someone who never uses the site.

const mockViews: { mounts: number; props: Record<string, any> | null } = { mounts: 0, props: null };
jest.mock('react-native-webview', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  const WebView = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    React.useImperativeHandle(ref, () => ({ injectJavaScript: () => {} }));
    React.useEffect(() => {
      mockViews.mounts++;
      mockViews.props = props;
      return () => void (mockViews.props = null);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return null;
  });
  return { WebView };
});
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());

import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { mem } from './helpers/memoryKv';
import { bridge } from '../src/net/bridge';
import { BridgeHost } from '../src/net/BridgeHost';
import { usesFfn } from '../src/state/session';

const ready = () => mockViews.props!.onMessage({ nativeEvent: { data: JSON.stringify({ type: 'ready', challenge: false, cookies: 'a=1', href: 'https://www.fanfiction.net/' }) } });
let tree: ReactTestRenderer;

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

it('stays away from someone who never uses the site', () => {
  mem.set('ffnLogin', false);
  expect(usesFfn()).toBe(false);
  act(() => void (tree = create(<BridgeHost />)));
  act(() => void jest.advanceTimersByTime(60_000));
  expect(mockViews.mounts).toBe(0);
});

it('is there for a first screen that asked before it was listening; a new one comes after memory was short', () => {
  // The screen comes first in the tree, so its effect runs first.
  const Screen = () => {
    useEffect(() => void bridge.request('/s/1/1').catch(() => {}), []);
    return null;
  };
  act(() => void (tree = create(<><Screen /><BridgeHost /></>)));
  expect(mockViews.mounts).toBe(1);
  act(ready);
  act(() => void jest.advanceTimersByTime(60_000)); // the request gave up
  expect([bridge.status, bridge.busy]).toEqual(['ready', false]);
  // Asked for again before the old one is off the screen.
  act(() => {
    bridge.rest();
    void bridge.request('/s/1/2').catch(() => {});
  });
  expect(mockViews.mounts).toBe(2);
  act(ready);
  expect(bridge.pageReady).toBe(true);
  act(() => void jest.advanceTimersByTime(60_000));
  act(() => bridge.rest());
  expect(mockViews.props).toBeNull();
});
