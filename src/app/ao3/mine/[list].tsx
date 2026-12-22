// The user's own AO3 lists as story cards: bookmarks, history and Marked for Later.

import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { FlatList, Linking, View } from 'react-native';
import { StoryCard } from '../../../components/StoryCard';
import { Empty, ErrorView, Loading } from '../../../components/states';
import { IconButton, T } from '../../../components/ui';
import { noteListed } from '../../../features/accountSync';
import { useAo3Session } from '../../../hooks/useAo3Session';
import { usePaged } from '../../../hooks/useQuery';
import { ao3ListUrl, fetchMyList, type Ao3List, type Ao3ListItem } from '../../../sources/ao3/account';
import { useTheme } from '../../../theme';

const LISTS: Record<Ao3List, { title: string; empty: string }> = {
  bookmarks: { title: 'AO3 bookmarks', empty: 'Works you bookmark on AO3 show up here.' },
  history: { title: 'AO3 history', empty: 'Works you open on AO3 while logged in show up here, if history is on in your AO3 preferences.' },
  later: { title: 'Marked for Later', empty: 'Use “Mark for later on AO3” in a story’s ⋯ menu to add works.' },
};

export default function Ao3MineScreen() {
  const { list } = useLocalSearchParams<{ list: string }>();
  const { username } = useAo3Session();
  if (!username || !Object.prototype.hasOwnProperty.call(LISTS, list)) return <Redirect href={{ pathname: '/account/[source]', params: { source: 'ao3' } }} />;
  return <MyList list={list as Ao3List} user={username} />;
}

function MyList({ list, user }: { list: Ao3List; user: string }) {
  const c = useTheme();
  const url = ao3ListUrl(user, list);
  const works = usePaged<Ao3ListItem>(`ao3:mine:${user}:${list}`, async (page) => {
    const got = await fetchMyList(list, page);
    noteListed(got.items.map((i) => i.story));
    return got;
  }, (i) => i.story.key);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: LISTS[list].title, headerRight: () => <IconButton icon="globe-outline" label="Open on AO3" onPress={() => Linking.openURL(url).catch(() => {})} /> }} />
      <FlatList
        data={works.items}
        keyExtractor={(i) => i.story.key}
        renderItem={({ item }) => (
          <View>
            {!!item.note && (
              <T muted size={12} style={{ paddingHorizontal: 16, marginTop: 8 }}>
                {item.note}
              </T>
            )}
            <StoryCard story={item.story} showFandom />
          </View>
        )}
        onEndReached={works.loadMore}
        onEndReachedThreshold={0.6}
        onRefresh={works.refresh}
        refreshing={works.refreshing}
        ListEmptyComponent={
          works.loading ? (
            <Loading label="Loading from AO3…" />
          ) : works.error ? (
            <ErrorView error={works.error} onRetry={works.refresh} webUrl={url} />
          ) : (
            <Empty icon="library-outline" title="Nothing here yet" message={LISTS[list].empty} />
          )
        }
        ListFooterComponent={works.loadingMore ? <Loading /> : works.error && works.items.length ? <ErrorView error={works.error} onRetry={works.retry} /> : <View style={{ height: 24 }} />}
      />
    </View>
  );
}
