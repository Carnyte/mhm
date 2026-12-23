// "Find on another site" (story page → ⋯): the same story on the other sites that are on, and the reader's
// place brought over to it. One search per site when the screen opens (the user asked for it) and one per
// tap on Search; picking a result asks its site for the chapter list and says exactly what would go where
// before anything changes. The story here keeps everything (src/features/elsewhere.ts).

import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { StoryCard } from '../components/StoryCard';
import { toast } from '../components/Sheet';
import { Empty, ErrorView, Loading, Notice } from '../components/states';
import { Button, haptic, Input, Row, Section, T } from '../components/ui';
import { openStory } from '../features/actions';
import { fetchStory } from '../features/chapters';
import { bringPlace, otherSites, planMove, searchSite, type MovePlan } from '../features/elsewhere';
import { peekCache, useQuery } from '../hooks/useQuery';
import { keyFromParam, splitKey, type StoryKey } from '../sources/keys';
import { infoFromLibrary } from '../sources/meta';
import { getSource } from '../sources/registry';
import { byLikeness, searchWords } from '../sources/sameStory';
import type { Source, StoryInfo, StoryMeta } from '../sources/types';
import { setInLibrary, useLibraryStory, type LibraryStory } from '../state/library';
import { useTheme } from '../theme';
import { errorMessage, formatFull, pluralize } from '../utils/format';

/** Results shown per site before "Show all". */
const SHOWN = 4;

export default function ElsewhereScreen() {
  const c = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const key = keyFromParam(id);
  const lib = useLibraryStory(key);
  // A story that isn't in the library (its page is open underneath) can be looked for too.
  const story = useMemo(() => (lib ? infoFromLibrary(lib) : key ? peekCache<StoryInfo>(`story:${key}`) : undefined), [lib, key]);
  const [text, setText] = useState(() => searchWords(story?.title ?? ''));
  const [asked, setAsked] = useState(text);
  const [picked, setPicked] = useState<StoryMeta>();
  const sites = useMemo(() => (key ? otherSites(key) : []), [key]);

  let body;
  if (!key || !story) body = <Empty icon="help-circle-outline" title="Story not found" message="Open the story’s page and try again from its ⋯ menu." />;
  else if (!sites.length) body = <Empty icon="globe-outline" title="No other site to search" message="Turn on another site in Settings → Sources." />;
  else if (picked) body = <Plan key={picked.key} from={lib} story={story} pick={picked} onBack={() => setPicked(undefined)} />;
  else {
    body = (
      <>
        <View style={styles.search}>
          <T muted size={14}>
            Looking for “{story.title}”{story.author ? ` by ${story.author.name}` : ''}. Its author may use another name there.
          </T>
          <Input icon="search" value={text} onChangeText={setText} onSubmitEditing={() => setAsked(searchWords(text))} returnKeyType="search" placeholder="Title" accessibilityLabel="Title to search for" autoCorrect={false} />
          {searchWords(text) !== asked && !!searchWords(text) && <Button small title="Search" icon="search" onPress={() => setAsked(searchWords(text))} />}
        </View>
        {sites.map((s) => (
          <SiteResults key={s.id} site={s} title={asked} mine={story} started={!!lib?.lastReadAt} onPick={setPicked} />
        ))}
      </>
    );
  }
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Find on another site' }} />
      {body}
    </ScrollView>
  );
}

function SiteResults({ site, title, mine, started, onPick }: { site: Source; title: string; mine: StoryInfo; started: boolean; onPick: (s: StoryMeta) => void }) {
  const [all, setAll] = useState(false);
  const q = useQuery(title ? `elsewhere:${site.id}:${title}` : null, () => searchSite(site, title));
  const ranked = useMemo(() => byLikeness(mine, q.data ?? []), [mine, q.data]);
  return (
    <View>
      <T size={18} weight="700" accessibilityRole="header" style={styles.head}>
        {site.name}
      </T>
      {q.loading ? (
        <Loading label={`Searching ${site.name}…`} />
      ) : q.error && !q.data ? (
        <ErrorView error={q.error} onRetry={q.refresh} />
      ) : !ranked.length ? (
        <T muted size={14} style={{ paddingHorizontal: 16 }}>
          {title ? `Nothing called that on ${site.name}. Try fewer words.` : 'Type a title to search for.'}
        </T>
      ) : (
        <>
          {(all ? ranked : ranked.slice(0, SHOWN)).map(({ story, like }) => (
            <View key={story.key}>
              <StoryCard story={story} />
              <View style={styles.pick}>
                <T size={13} muted={!like.likely} weight={like.likely ? '600' : undefined} style={{ flex: 1 }}>
                  {like.why || 'Not much alike'}
                </T>
                <Button small kind={like.likely ? 'primary' : 'secondary'} title={started ? 'Bring my place' : 'Use this one'} onPress={() => onPick(story)} />
              </View>
            </View>
          ))}
          {!all && ranked.length > SHOWN && <Button small kind="ghost" title={`Show all ${ranked.length}`} onPress={() => setAll(true)} style={{ alignSelf: 'center' }} />}
        </>
      )}
    </View>
  );
}

const named = (info: StoryInfo, n: number) => {
  const t = info.chapterList[n - 1]?.title?.trim();
  return !t || /^chapter\s*\d+$/i.test(t) ? `Chapter ${n}` : `Chapter ${n}, “${t}”`;
};

/** What goes where, then the button that does it. */
function Plan({ from, story, pick, onBack }: { from?: LibraryStory; story: StoryInfo; pick: StoryMeta; onBack: () => void }) {
  const q = useQuery(`story:${pick.key}`, () => fetchStory(pick.key), { staleMs: 10 * 60_000 });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const site = getSource(pick.source).name;
  const titles = useMemo(() => story.chapterList.map((ch) => ch.title), [story]);
  const plan = useMemo<MovePlan | undefined>(() => (from && q.data ? planMove(from, titles, q.data) : undefined), [from, titles, q.data]);

  if (!q.data) return <View style={{ paddingTop: 20 }}>{q.error ? <ErrorView error={q.error} onRetry={q.refresh} /> : <Loading label={`Reading its chapter list on ${site}…`} />}</View>;
  const to = q.data;

  const go = async () => {
    setBusy(true);
    try {
      if (from) await bringPlace(from, titles, to);
      else setInLibrary(to, true);
      haptic('success');
      setDone(true);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (done) return <Done from={from} to={to} site={site} />;
  const { place } = plan ?? {};
  return (
    <>
      <View style={{ paddingTop: 12 }}>
        <StoryCard story={to} />
      </View>
      <Section title="What goes along" footer="The copy you have stays as it is, with its own place, bookmarks and text.">
        <Row title="Chapters" subtitle={plan && plan.match.named > 0 ? `${formatFull(plan.match.named)} matched by title or number` : 'Matched in order'} value={`${formatFull(story.chapterList.length)} here, ${formatFull(to.chapterList.length)} there`} />
        {plan && place && (
          <Row
            title="Your place"
            subtitle={
              plan.keepsItsPlace
                ? 'You read the other copy later than this one, so it keeps its own place'
                : place.exact
                  ? `${named(story, place.from)} → ${named(to, place.to)}`
                  : `${named(story, place.from)} isn’t there, so you’d go on at the start of ${named(to, place.to)}`
            }
          />
        )}
        {plan && plan.read > 0 && <Row title="Chapters marked read" value={plan.readThere === plan.read ? formatFull(plan.read) : `${formatFull(plan.readThere)} of ${formatFull(plan.read)}`} />}
        {plan && plan.bookmarks > 0 && <Row title="Bookmarks" value={formatFull(plan.bookmarks)} />}
        {plan && plan.collections > 0 && <Row title="Collections" value={formatFull(plan.collections)} />}
        {!plan && <Row title="Add it to your library" subtitle="The story you came from isn’t in your library, so there’s no place to bring" />}
      </Section>
      <View style={styles.buttons}>
        {story.chapterList.length > to.chapterList.length && (
          <Notice icon="alert-circle-outline" title={`This copy is ${pluralize(story.chapterList.length - to.chapterList.length, 'chapter')} shorter`} message="Check that it’s the same story, and that it isn’t an older version." />
        )}
        <Button title={plan?.place ? 'Bring my place over' : 'Add it to my library'} icon="swap-horizontal-outline" loading={busy} disabled={busy} onPress={go} />
        <Button title="Look at another result" kind="ghost" disabled={busy} onPress={onBack} />
      </View>
    </>
  );
}

function Done({ from, to, site }: { from?: LibraryStory; to: StoryInfo; site: string }) {
  const old = useLibraryStory((from?.key ?? null) as StoryKey | null);
  const own = from ? splitKey(from.key).source : undefined;
  return (
    <View style={[styles.buttons, { paddingTop: 24 }]}>
      <Notice icon="checkmark-circle-outline" title={`“${to.title}” on ${site} is in your library`} message={from?.lastReadAt ? 'Continue there from where you were. The copy you had is still here too.' : undefined} />
      <Button title={`Open it on ${site}`} icon="book-outline" onPress={() => openStory(to.key)} />
      {/* An imported story's text exists nowhere else: deleting it is its own menu's business. */}
      {!!old?.inLibrary && own !== 'local' && (
        <Button
          title={`Remove the ${getSource(own!).short} copy from library`}
          kind="secondary"
          icon="bookmark-outline"
          onPress={() => {
            setInLibrary(old, false);
            toast('Removed from library', 'success');
          }}
        />
      )}
      <Button title="Done" kind="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
    </View>
  );
}

const styles = StyleSheet.create({
  search: { padding: 16, gap: 10 },
  head: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 18, marginBottom: 10 },
  buttons: { paddingHorizontal: 16, paddingTop: 20, gap: 12 },
});
