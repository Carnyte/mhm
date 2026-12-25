// Login session derived from the bridge's cookies (`funn` = username), plus the cached user id.

import { useEffect, useSyncExternalStore } from 'react';
import { kv } from '../db/kv';
import { findMyUserId } from '../ffn/api';
import { bridge, type BridgeStatus } from '../net/bridge';
import { usernameFromCookies } from '../net/challenge';
import { libraryStore } from './library';

export interface Session {
  loggedIn: boolean;
  username?: string;
  userId?: number;
}

let cachedUserId: { username: string; id: number } | undefined = kv.getSync('myUser');
let lookingUp = false;
let snapshot: Session = compute();

function compute(): Session {
  const username = usernameFromCookies(bridge.cookies);
  return {
    loggedIn: !!username,
    username,
    userId: username && cachedUserId?.username === username ? cachedUserId.id : undefined,
  };
}

/** Whether this phone has anything to do with FanFiction.net: its hidden browser then comes up at launch, else at the first request. */
export function usesFfn(): boolean {
  // Not known yet (a new install, or an update from a version that didn't note it): looked at once.
  if (cachedUserId || kv.getSync('ffnLogin') !== false) return true;
  const st = libraryStore.get();
  return Object.values(st.stories).some((s) => s.source === 'ffn') || Object.values(st.authors).some((a) => a.source === 'ffn');
}

const listeners = new Set<() => void>();
let noted: boolean | undefined = kv.getSync('ffnLogin');

function refresh() {
  const next = compute();
  if (bridge.status === 'ready' && noted !== next.loggedIn) {
    noted = next.loggedIn;
    kv.set('ffnLogin', noted).catch(() => {});
  }
  if (next.loggedIn !== snapshot.loggedIn || next.username !== snapshot.username || next.userId !== snapshot.userId) {
    snapshot = next;
    listeners.forEach((l) => l());
    if (next.loggedIn && !next.userId && !lookingUp && bridge.status === 'ready') lookupUserId(next.username!);
  }
}

bridge.subscribe(refresh);

async function lookupUserId(username: string) {
  lookingUp = true;
  try {
    const id = await findMyUserId(username);
    if (id) {
      cachedUserId = { username, id };
      kv.set('myUser', cachedUserId).catch(() => {});
      refresh();
    }
  } finally {
    lookingUp = false;
  }
}

export function setMyUserId(username: string, id: number) {
  cachedUserId = { username, id };
  kv.set('myUser', cachedUserId).catch(() => {});
  refresh();
}

export function getSession(): Session {
  return snapshot;
}

export function useSession(): Session {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => snapshot,
    () => snapshot,
  );
}

/** `ask`: a screen that shows the connection is in front, so there has to be one. */
export function useBridgeStatus(ask = false): BridgeStatus {
  const status = useSyncExternalStore(
    (fn) => bridge.subscribe(fn),
    () => bridge.status,
    () => bridge.status,
  );
  useEffect(() => {
    if (ask) bridge.want();
  }, [ask, status]);
  return status;
}
