// What this session has seen of the logged-in user's own state on AO3: the pseud they post as, and
// per work their subscription, bookmark and kudos. Kept in memory only and forgotten on login, logout
// or a change of user; every work page fetched while logged in refreshes it (src/sources/ao3/api.ts).

import { siteChanges } from '../changes';
import type { Ao3WorkAccount } from './parsers/mine';
import { getAo3Session, subscribeAo3Session } from './session';

type WorkState = Omit<Ao3WorkAccount, 'pseudId'> & { kudos?: boolean };

const works = new Map<string, WorkState>();
let pseud: string | undefined;

export function forgetMine() {
  works.clear();
  pseud = undefined;
  siteChanges.set((n) => n + 1);
}
subscribeAo3Session(forgetMine);

export function noteMine(workId: string, seen: WorkState & { pseudId?: string }) {
  const { pseudId, ...state } = seen;
  if (pseudId && getAo3Session().loggedIn) pseud = pseudId;
  if (!Object.keys(state).length) return;
  const next = { ...works.get(workId), ...state };
  works.delete(workId);
  works.set(workId, next);
  while (works.size > 300) works.delete(works.keys().next().value as string);
  siteChanges.set((n) => n + 1);
}

export const mineOf = (workId: string): WorkState => works.get(workId) ?? {};
export const myPseudId = () => pseud;
