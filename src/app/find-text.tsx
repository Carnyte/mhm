// "Search inside stories" (More, and the Library's search): lines from every story saved on this phone
// (src/features/textSearch.ts), by story; a tap opens the reader at the line.

import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, SectionList, StyleSheet, View } from 'react-native';
import { Empty } from '../components/states';
import { Input, T } from '../components/ui';
import { cleanQuery, MAX_HITS, searchText, tooShort, type SearchDone, type TextHit } from '../features/textSearch';
import type { StoryKey } from '../sources/keys';
import { patchStory } from '../state/library';
import { useTheme } from '../theme';
import { errorMessage, formatFull, pluralize } from '../utils/format';

interface Search {
  query: string;
  hits: TextHit[];
  done?: SearchDone;
  error?: string;
}

/** Opens the reader at the line, with every place it's in the chapter marked. */
function open(hit: TextHit) {
  patchStory(hit.story.key, (s) => ({ chapterProgress: { ...(s.chapterProgress ?? {}), [hit.chapter]: Math.min(hit.place, 0.99) } }));
  router.push({ pathname: '/read/[id]', params: { id: hit.story.key, ch: String(hit.chapter), find: hit.match } });
}

export default function FindTextScreen() {
  const c = useTheme();
  const params = useLocalSearchParams<{ q?: string }>();
  const [text, setText] = useState(params.q ?? '');
  const [query, setQuery] = useState(tooShort(params.q ?? '') ? '' : (params.q ?? ''));
  const [search, setSearch] = useState<Search>({ query: '', hits: [] });
  // Another query: nothing of the last one's stays on screen.
  const now = search.query === query ? search : { query, hits: [] };

  useEffect(() => {
    if (!query) return;
    const ctrl = new AbortController();
    const mine = (s: Search) => (s.query === query ? s : { query, hits: [] });
    searchText(query, (hits) => !ctrl.signal.aborted && setSearch((s) => ({ ...mine(s), hits: [...mine(s).hits, ...hits] })), ctrl.signal)
      .then((done) => !ctrl.signal.aborted && setSearch((s) => ({ ...mine(s), done })))
      .catch((e) => !ctrl.signal.aborted && setSearch((s) => ({ ...mine(s), error: errorMessage(e) })));
    return () => ctrl.abort();
  }, [query]);

  const sections = useMemo(() => {
    const by = new Map<StoryKey, { story: TextHit['story']; data: TextHit[] }>();
    for (const h of now.hits) {
      const s = by.get(h.story.key);
      if (s) s.data.push(h);
      else by.set(h.story.key, { story: h.story, data: [h] });
    }
    return [...by.values()];
  }, [now.hits]);

  const submit = () => {
    if (tooShort(text)) return;
    if (cleanQuery(text) !== cleanQuery(query)) setSearch({ query: text, hits: [] });
    setQuery(text);
  };
  const searching = !!query && !now.done && !now.error;
  const status = now.error
    ? `The search stopped: ${now.error}`
    : now.done?.more
      ? `The first ${formatFull(MAX_HITS)} chapters with it. More words find fewer.`
      : now.hits.length
        ? `In ${pluralize(now.hits.length, 'chapter')} of ${pluralize(sections.length, 'story', 'stories')}${searching ? ' so far' : ''}`
        : searching
          ? 'Looking through your stories…'
          : '';

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: 'Search inside stories' }} />
      <View style={{ padding: 16, paddingBottom: 8, gap: 10 }}>
        <Input
          icon="search"
          value={text}
          onChangeText={setText}
          onSubmitEditing={submit}
          onClear={() => {
            setText('');
            setQuery('');
          }}
          placeholder="A line, a name, a word"
          accessibilityLabel="Words to look for"
          returnKeyType="search"
          autoFocus={!params.q}
          autoCorrect={false}
        />
        {!!query && !!status && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} accessibilityLiveRegion="polite">
            {searching && <ActivityIndicator size="small" color={c.textMuted} />}
            <T muted size={13} style={{ flex: 1 }}>
              {status}
            </T>
          </View>
        )}
      </View>
      <SectionList
        sections={sections}
        keyExtractor={(h) => `${h.story.key}:${h.chapter}`}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: 32, flexGrow: 1 }}
        renderSectionHeader={({ section }) => (
          <View style={styles.head}>
            <T size={16} weight="700" numberOfLines={1} accessibilityRole="header">
              {section.story.title}
            </T>
            {!!section.story.author?.name && (
              <T muted size={13} numberOfLines={1}>
                {section.story.author.name}
              </T>
            )}
          </View>
        )}
        renderItem={({ item: h }) => (
          <Pressable onPress={() => open(h)} accessibilityRole="button" style={({ pressed }) => [styles.hit, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : 'transparent' }]}>
            <T muted size={12} numberOfLines={1}>
              Chapter {h.chapter}
              {chapterName(h)}
              {h.count > 1 ? ` · ${h.count} times` : ''}
            </T>
            <T size={15} style={{ lineHeight: 21, marginTop: 2 }}>
              {h.before}
              <T size={15} weight="700">
                {h.match}
              </T>
              {h.after}
            </T>
          </Pressable>
        )}
        ListEmptyComponent={
          searching || now.error ? null : query ? (
            <Empty icon="search-outline" title="Not in your stories" message="Only text saved on this phone is searched: imported and clipped stories, downloads, and chapters you’ve opened." />
          ) : (
            <Empty icon="search-outline" title="Find a line you remember" message="Looks through the text of every story saved on this phone. Works offline." />
          )
        }
      />
    </View>
  );
}

function chapterName(h: TextHit): string {
  const t = h.story.chapterTitles?.[h.chapter - 1]?.trim();
  return t && !/^chapter\s*\d+$/i.test(t) ? ` · ${t}` : '';
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 4 },
  hit: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
});
