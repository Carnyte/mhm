// AO3's slots on the shared screens (see src/sources/ui.ts): its stats (words, chapters n/?,
// kudos, hits, bookmarks, comments, dates), tag groups, warnings line, rating badge, series, and
// "Open on AO3" in the menus; kudos, Subscribe, comments, bookmarks and Marked for Later (actions.ts).

import { router } from 'expo-router';
import { Linking } from 'react-native';
import { showActions, type SheetAction } from '../../components/Sheet';
import { keyOf, libraryStore, statsOf, type AnyStory } from '../../state/library';
import { formatDate, formatFull, formatNumber, readingTime } from '../../utils/format';
import type { StoryInfo, Tag } from '../types';
import type { SourceUi } from '../ui';
import { giveKudos, hasKudos, isSubscribed, openBookmarkForm, openComments, saveForLater, toggleSubscription } from './actions';
import { NO_WARNING, isAdultRating, ratingShort } from './constants';
import { getAo3Session } from './session';
import { setSkinOn, skinOf } from './skins';
import { AO3_ORIGIN, splitAuthorId, workUrl } from './urls';

const openOnAo3 = (url: string): SheetAction => ({ label: 'Open on AO3', icon: 'globe-outline', onPress: () => Linking.openURL(url).catch(() => {}) });

const bookmark = (s: AnyStory): SheetAction => ({ label: 'Bookmark on AO3…', icon: 'bookmarks-outline', onPress: () => openBookmarkForm(s) });
const later = (s: AnyStory): SheetAction => ({ label: 'Mark for later on AO3', icon: 'time-outline', onPress: () => saveForLater(s) });
const subscription = (s: AnyStory): SheetAction => ({
  label: isSubscribed(s) ? 'Unsubscribe on AO3' : 'Subscribe on AO3',
  icon: isSubscribed(s) ? 'notifications-off-outline' : 'notifications-outline',
  onPress: () => toggleSubscription(s),
});

/** Comments are per chapter: the story page opens those of the chapter being read. */
const currentChapter = (s: AnyStory) => Math.min(s.chapters || 1, libraryStore.get().stories[keyOf(s)]?.lastChapter ?? 1);

const tagsOf = (s: { tags?: Tag[] }, kind: Tag['kind']) => (s.tags ?? []).filter((t) => t.kind === kind).map((t) => t.label);

/** Warnings worth flagging (not "No Archive Warnings Apply"). */
function warnings(s: { tags?: Tag[] }): string[] {
  return tagsOf(s, 'warning').filter((w) => !NO_WARNING.has(w));
}

/** "8/?" or "17/17". */
export function chapterCount(s: { chapters: number; plannedChapters?: number | null; complete?: boolean }): string {
  const planned = s.plannedChapters === undefined ? (s.complete ? s.chapters : null) : s.plannedChapters;
  return `${s.chapters}/${planned ?? '?'}`;
}

export const ao3Ui: SourceUi = {
  words: { unit: 'chapter', follow: 'Subscribe', endorse: 'Kudos', discuss: 'Comments' },

  statCells: (s) => [
    { label: 'Words', value: formatFull(s.words) },
    { label: 'Chapters', value: chapterCount(s) },
    { label: 'Reading time', value: readingTime(s.words) },
    { label: 'Kudos', value: formatFull(s.stats.kudos ?? 0) },
    { label: 'Hits', value: formatFull(s.stats.hits ?? 0) },
    { label: 'Bookmarks', value: formatFull(s.stats.bookmarks ?? 0) },
    { label: 'Comments', value: formatFull(s.stats.comments ?? 0), onPress: () => openComments(s, currentChapter(s)) },
    { label: s.complete ? 'Completed' : 'Updated', value: s.updated ? formatDate(s.updated) : '—' },
    { label: 'Published', value: s.published ? formatDate(s.published) : '—' },
  ],

  statLine: (s: AnyStory) => {
    const st = statsOf(s);
    const m = s as { tags?: Tag[]; plannedChapters?: number | null; restricted?: boolean };
    return [
      m.restricted ? 'Locked' : undefined,
      ratingShort(s.rating),
      warnings(m).length ? '⚠' : undefined,
      s.language,
      `${chapterCount({ chapters: s.chapters, plannedChapters: m.plannedChapters, complete: s.complete })} ch`,
      `${formatNumber(s.words)} words`,
      st.kudos ? `${formatNumber(st.kudos)} kudos` : undefined,
      st.hits ? `${formatNumber(st.hits)} hits` : undefined,
    ]
      .filter(Boolean)
      .join(' · ');
  },

  tagGroups: (s) =>
    [
      { label: s.fandoms && s.fandoms.length > 1 ? 'Fandoms' : 'Fandom', tags: tagsOf(s, 'fandom'), open: true },
      { label: 'Categories', tags: tagsOf(s, 'category'), open: true },
      { label: 'Relationships', tags: tagsOf(s, 'relationship') },
      { label: 'Characters', tags: tagsOf(s, 'character') },
      { label: 'Additional tags', tags: tagsOf(s, 'freeform') },
    ].filter((g) => g.tags.length),

  tagRoute: (tag) => ({ pathname: '/ao3/works', params: { tag } }),

  warningLine: (s) => {
    const w = warnings(s);
    return w.length ? `⚠ ${w.join(', ')}` : null;
  },

  ratingBadge: (s) => (s.rating ? { label: ratingShort(s.rating) ?? s.rating, adult: isAdultRating(s.rating) } : { label: 'Not Rated', adult: true }),

  seriesRoute: (series) => ({ pathname: '/ao3/series/[id]', params: { id: series.id, title: series.title } }),

  storyActions: (s: StoryInfo) => ({
    endorse: { label: hasKudos(s) ? 'Kudos left' : 'Kudos', icon: hasKudos(s) ? 'heart' : 'heart-outline', onPress: () => giveKudos(s) },
    follow: isSubscribed(s)
      ? { label: 'Subscribed', icon: 'notifications', onPress: () => showActions([subscription(s)], 'Subscribed', 'AO3 emails you about new chapters, and FicShelf checks for them.') }
      : { label: 'Subscribe', icon: 'notifications-outline', onPress: () => toggleSubscription(s) },
    discuss: { label: 'Comments', icon: 'chatbubble-ellipses-outline', onPress: () => openComments(s, currentChapter(s)) },
    menu: [
      bookmark(s),
      later(s),
      openOnAo3(workUrl(s.remoteId)),
      ...(s.series ?? []).map(
        (x): SheetAction => ({
          label: `Series: ${x.title}`,
          icon: 'library-outline',
          onPress: () => router.push({ pathname: '/ao3/series/[id]', params: { id: x.id, title: x.title } }),
        }),
      ),
    ],
  }),

  chapterActions: (s, chapter) => {
    const ch = s.chapterList.find((c) => c.number === chapter);
    return [
      { label: 'Comments on this chapter', icon: 'chatbubbles-outline', onPress: () => openComments(s, chapter, { cid: ch?.remoteId }) },
      openOnAo3(workUrl(s.remoteId, ch?.remoteId)),
    ];
  },

  readerActions: (s, chapter, ctx) => {
    const id = ctx.content?.remoteId ?? s.chapterList.find((c) => c.number === chapter)?.remoteId;
    const skin = skinOf(s.remoteId);
    return {
      menu: [
        ...(skin
          ? [{ label: skin.on ? 'Hide the creator’s style' : 'Show the creator’s style', icon: 'color-palette-outline' as const, onPress: () => setSkinOn(s.remoteId, !skin.on) }]
          : []),
        { label: 'Leave kudos', icon: 'heart-outline', onPress: () => giveKudos(s) },
        { label: 'Comments', icon: 'chatbubbles-outline', onPress: () => openComments(s, chapter, { cid: id }) },
        subscription(s),
        openOnAo3(workUrl(s.remoteId, id)),
      ],
      end: [
        { id: 'kudos', label: '♥ Kudos', onPress: () => giveKudos(s) },
        { id: 'comment', label: 'Comment', onPress: () => openComments(s, chapter, { cid: id, compose: true }) },
      ],
    };
  },

  cardActions: (s) => (getAo3Session().loggedIn ? [subscription(s), later(s)] : []),

  // 'user/pseud'; Anonymous (no id) and orphan_account have no page worth opening.
  authorRoute: (a) => {
    const id = String(a.id ?? '');
    if (!id || id.startsWith('orphan_account')) return null;
    const { user, pseud } = splitAuthorId(id);
    return { pathname: '/ao3/user/[name]', params: { name: user, ...(pseud ? { pseud } : {}) } };
  },

  // AO3 pages the app has no screen for open in Safari.
  webRoute: () => null,

  creatorStyle: (s) => skinOf(s.remoteId),

  signedInRoute: (url) =>
    getAo3Session().loggedIn && url.startsWith(`${AO3_ORIGIN}/`)
      ? { pathname: '/signin/[source]', params: { source: 'ao3', mode: 'browse', path: url.slice(AO3_ORIGIN.length), title: 'AO3' } }
      : null,

  fandomRoute: (s) => {
    const fandom = tagsOf(s, 'fandom')[0] ?? s.fandoms?.[0];
    return fandom ? { pathname: '/ao3/works', params: { tag: fandom } } : null;
  },
};
