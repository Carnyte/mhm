// The full chapter titles the library knows survive AO3's chapter menu, which cuts long ones to 51
// characters and "..." (withKnownTitles; POL-8).

import { withKnownTitles } from '../src/sources/meta';

const FULL = 'In Which the Lighthouse Keeper Counts Every Ship Twice Before Dawn';
const CUT = 'In Which the Lighthouse Keeper Counts Every Ship Tw...';
const cut = (number: number, title: string, remoteId?: string) => ({ number, title, abbreviated: true, ...(remoteId ? { remoteId } : {}) });

describe('withKnownTitles', () => {
  it('puts the full title back, found by the chapter’s id even after chapters moved', () => {
    expect(withKnownTitles([cut(2, CUT, 'b')], { chapterTitles: [FULL, 'Other'], chapterIds: ['b', 'x'] })).toEqual([{ number: 2, title: FULL, remoteId: 'b' }]);
  });

  it('goes by number when no ids are known', () => {
    expect(withKnownTitles([{ number: 1, title: 'One' }, cut(2, CUT)], { chapterTitles: ['Uno', FULL] })).toEqual([{ number: 1, title: 'One' }, { number: 2, title: FULL }]);
  });

  it('keeps the site’s title when the stored one is another chapter’s', () => {
    const list = [cut(1, CUT, 'a')];
    expect(withKnownTitles(list, { chapterTitles: ['Something else entirely, and long enough to be a full title'], chapterIds: ['a'] })).toEqual(list);
    expect(withKnownTitles(list, { chapterTitles: [FULL], chapterIds: ['z'] })).toEqual(list);
  });

  it('hands back the same list when nothing was shortened', () => {
    const list = [{ number: 1, title: 'One' }];
    expect(withKnownTitles(list, { chapterTitles: ['Uno'] })).toBe(list);
  });
});
