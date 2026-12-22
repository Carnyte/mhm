// The buttons that do something on AO3 (story page, reader, card menus): each asks for the login
// when AO3 needs one, shows AO3's own answer, and keeps the library's Follows in step. The requests
// are in account.ts.

import { router } from 'expo-router';
import { toast } from '../../components/Sheet';
import { keyOf, libraryStore, patchStory, upsertStory, type AnyStory } from '../../state/library';
import { errorMessage } from '../../utils/format';
import { splitKey } from '../keys';
import { Ao3BusyError, leaveKudos, markForLater, subscribeWork, unsubscribeWork } from './account';
import { Ao3RestrictedError } from './api';
import { mineOf } from './mine';
import { getAo3Session } from './session';

export const AO3_SIGN_IN = { pathname: '/signin/[source]', params: { source: 'ao3' } } as const;

const idOf = (s: AnyStory) => splitKey(keyOf(s)).remoteId;

export function requireAo3Login(): boolean {
  if (getAo3Session().loggedIn) return true;
  toast('Log in to AO3 first');
  router.push(AO3_SIGN_IN);
  return false;
}

/** Shows what went wrong; a login that has run out also opens the login page. */
export function showAo3Problem(e: unknown) {
  toast(errorMessage(e), e instanceof Ao3BusyError ? 'info' : 'error');
  if (e instanceof Ao3RestrictedError) router.push(AO3_SIGN_IN);
}

/** Subscribed, as far as is known: AO3's own page this session, else the library's Follows. */
export function isSubscribed(s: AnyStory): boolean {
  const seen = mineOf(idOf(s)).subscriptionId;
  return seen === undefined ? !!libraryStore.get().stories[keyOf(s)]?.followed : seen !== null;
}

export const hasKudos = (s: AnyStory) => !!mineOf(idOf(s)).kudos;

export async function giveKudos(s: AnyStory) {
  // AO3 takes kudos once per work, so there's nothing to ask it again.
  if (hasKudos(s)) return toast('You’ve left kudos on this work ♥');
  try {
    toast((await leaveKudos(idOf(s))) === 'left' ? 'Kudos left ♥' : 'You’ve already left kudos here ♥', 'success');
  } catch (e) {
    showAo3Problem(e);
  }
}

export async function toggleSubscription(s: AnyStory) {
  if (!requireAo3Login()) return;
  const key = keyOf(s);
  try {
    if (isSubscribed(s)) {
      const said = await unsubscribeWork(idOf(s));
      patchStory(key, { followed: false });
      toast(said, 'success');
    } else {
      const said = await subscribeWork(idOf(s));
      upsertStory(s, { followed: true, knownChapters: libraryStore.get().stories[key]?.knownChapters ?? s.chapters });
      toast(said, 'success');
    }
  } catch (e) {
    showAo3Problem(e);
  }
}

export async function saveForLater(s: AnyStory) {
  if (!requireAo3Login()) return;
  try {
    toast(await markForLater(idOf(s)), 'success');
  } catch (e) {
    showAo3Problem(e);
  }
}

export function openBookmarkForm(s: AnyStory) {
  if (!requireAo3Login()) return;
  router.push({ pathname: '/ao3/bookmark/[id]', params: { id: idOf(s), title: s.title } });
}

export function openComments(s: AnyStory, chapter: number, opts: { cid?: string; compose?: boolean } = {}) {
  router.push({
    pathname: '/comments/[key]',
    params: { key: keyOf(s), ch: String(chapter), chapters: String(s.chapters || 1), title: s.title, ...(opts.cid ? { cid: opts.cid } : {}), ...(opts.compose ? { compose: '1' } : {}) },
  });
}
