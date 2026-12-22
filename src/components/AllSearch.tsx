// "All" in Search: one search across the library and every site that's on. The library's matches
// need no request; each site is asked once, when the search is submitted, and shows its first
// results under its own heading. More pages, filters and other kinds of results are the site's own
// search, one tap away ("More on AO3"). A site that fails says so in its section only.

import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { filterStories, searchStories } from '../features/libraryFilters';
import { useQuery } from '../hooks/useQuery';
import type { SourceId } from '../sources/keys';
import { getSource } from '../sources/registry';
import type { StoryMeta } from '../sources/types';
import { useLibrary, type LibraryStory } from '../state/library';
import { hiddenFandomsOf, hidesFandom, useSettings } from '../state/settings';
import { useTheme } from '../theme';
import { StoryCard } from './StoryCard';
import { ErrorView, Loading } from './states';
import { Button, T } from './ui';

/** Results shown per section before "Show all". */
const SHOWN = 4;

export function AllSearch({ keywords, sources, onMore }: { keywords: string; sources: SourceId[]; onMore: (source: SourceId) => void }) {
  const stories = useLibrary((s) => s.stories);
  const mine = useMemo(() => searchStories(filterStories(Object.values(stories), 'all'), keywords), [stories, keywords]);
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
      {mine.length > 0 && <Results title="In your library" stories={mine} />}
      {sources.map((id) => (
        <SiteResults key={id} source={id} keywords={keywords} onMore={() => onMore(id)} />
      ))}
    </ScrollView>
  );
}

function Results({ title, total, stories }: { title: string; total?: string; stories: (StoryMeta | LibraryStory)[] }) {
  const [all, setAll] = useState(false);
  return (
    <View>
      <Heading title={title} detail={total ?? String(stories.length)} />
      {(all ? stories : stories.slice(0, SHOWN)).map((s) => (
        <StoryCard key={s.key} story={s} />
      ))}
      {!all && stories.length > SHOWN && <Button small kind="ghost" title={`Show all ${stories.length}`} onPress={() => setAll(true)} style={styles.more} />}
    </View>
  );
}

function SiteResults({ source, keywords, onMore }: { source: SourceId; keywords: string; onMore: () => void }) {
  const { name, search } = getSource(source);
  const hidden = useSettings((s) => hiddenFandomsOf(source, s));
  const q = useQuery(search ? `all:${source}:${keywords}` : null, () => search!({ text: keywords }, 1));
  const items = useMemo(() => q.data?.items.filter((s) => !hidesFandom(source, s, hidden)) ?? [], [q.data, hidden, source]);
  if (q.loading) {
    return (
      <View>
        <Heading title={name} />
        <Loading label={`Searching ${name}…`} />
      </View>
    );
  }
  if (q.error && !q.data) {
    return (
      <View>
        <Heading title={name} />
        <ErrorView error={q.error} onRetry={q.refresh} />
      </View>
    );
  }
  return (
    <View>
      {items.length ? (
        <Results title={name} total={q.data?.total} stories={items} />
      ) : (
        <View>
          <Heading title={name} />
          <T muted size={14} style={{ paddingHorizontal: 16 }}>
            No stories found on {name}.
          </T>
        </View>
      )}
      <Button small kind="secondary" title={`More on ${name}`} icon="options-outline" onPress={onMore} style={styles.more} />
    </View>
  );
}

function Heading({ title, detail }: { title: string; detail?: string }) {
  const c = useTheme();
  return (
    <View style={[styles.head, { borderColor: c.border }]}>
      <T size={18} weight="700" accessibilityRole="header">
        {title}
      </T>
      {!!detail && (
        <T muted size={13}>
          {detail}
        </T>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 18, paddingBottom: 6 },
  more: { alignSelf: 'center', marginTop: 8 },
});
