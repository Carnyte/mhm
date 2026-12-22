// The comments under a chapter, threaded, with a sheet for writing one. For any site whose source has
// `comments` (AO3). Asked for only when opened: nothing is loaded ahead.

import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState, useSyncExternalStore } from 'react';
import { FlatList, Linking, StyleSheet, View } from 'react-native';
import { CommentCompose, dropDraft } from '../../components/CommentCompose';
import { pickOption, showActions, toast } from '../../components/Sheet';
import { Empty, ErrorView, Loading } from '../../components/states';
import { Button, Chip, IconButton, T } from '../../components/ui';
import { openAuthor, storyUrl } from '../../features/actions';
import { usePaged } from '../../hooks/useQuery';
import { keyFromParam, splitKey, type StoryKey } from '../../sources/keys';
import { sourceOf } from '../../sources/registry';
import type { CommentItem, CommentPage, NewComment, Source, SourceComments } from '../../sources/types';
import { uiOf } from '../../sources/ui';
import { useLibraryStory } from '../../state/library';
import { useTheme } from '../../theme';
import { errorMessage, relativeTime } from '../../utils/format';

export default function CommentsScreen() {
  const { key: param } = useLocalSearchParams<{ key: string }>();
  const key = keyFromParam(param);
  const src = key ? sourceOf(key) : undefined;
  if (!key || !src?.comments) return <Empty icon="chatbubbles-outline" title="No comments here" message="This story’s comments can’t be shown in FicShelf." />;
  return <Comments storyKey={key} src={src} comments={src.comments} />;
}

/** Deeper replies stop moving right: a phone's width runs out. */
const MAX_INDENT = 4;

function Comments({ storyKey, src, comments }: { storyKey: StoryKey; src: Source; comments: SourceComments }) {
  const c = useTheme();
  const params = useLocalSearchParams<{ ch?: string; cid?: string; chapters?: string; title?: string; compose?: string }>();
  const lib = useLibraryStory(storyKey);
  const first = Number(params.ch) || 1;
  const [chapter, setChapter] = useState(first);
  const chapters = Math.max(first, Number(params.chapters) || lib?.chapters || 1);
  // The chapter's id, when the screen that opened this one knew it.
  const cid = chapter === first ? params.cid : undefined;
  const { remoteId } = splitKey(storyKey);
  const session = src.session;
  const loggedIn = useSyncExternalStore(
    (fn) => session?.subscribe(fn) ?? (() => {}),
    () => !!session?.get().loggedIn,
  );
  const list = usePaged<CommentItem, CommentPage>(
    // Logged in or out, the form (and what can be seen) differs.
    `comments:${storyKey}:${chapter}:${loggedIn}`,
    async (page) => {
      const r = await comments.list(remoteId, { number: chapter, remoteId: cid }, page);
      return { items: r.items, lastPage: r.lastPage, meta: r };
    },
    (x) => x.id,
  );
  const form = list.meta?.form;
  const [writing, setWriting] = useState(params.compose === '1');
  /** The comment being answered; none: a new one on the chapter. */
  const [answering, setAnswering] = useState<CommentItem>();
  const [problem, setProblem] = useState<string>();
  const title = params.title || lib?.title || 'Comments';

  const target = answering ? answering.reply : form;
  const draftId = answering ? `${storyKey}:to:${answering.id}` : `${storyKey}:${chapter}`;
  const write = (to?: CommentItem) => {
    setProblem(undefined);
    setAnswering(to);
    setWriting(true);
  };

  const send = async (text: NewComment) => {
    if (!target) return;
    setProblem(undefined);
    try {
      const said = await comments.post(target, text);
      dropDraft(draftId);
      setWriting(false);
      toast(said, 'success');
      list.refresh();
    } catch (e) {
      setProblem(errorMessage(e));
    }
  };

  // Where the user is logged in, so they can answer: the site's page in the app, else the browser.
  const open = (url: string) => {
    const route = uiOf(storyKey).signedInRoute?.(url);
    if (route) router.push(route);
    else Linking.openURL(url).catch(() => {});
  };
  const menu = (x: CommentItem) =>
    showActions(
      [
        // The sheet closes before the next one opens (iOS shows one at a time).
        ...(x.reply ? [{ label: 'Reply', icon: 'arrow-undo-outline' as const, onPress: () => setTimeout(() => write(x), 350) }] : []),
        { label: `Open on ${src.name}`, icon: 'globe-outline', onPress: () => open(x.url) },
        ...(x.author ? [{ label: `More by ${x.name}`, icon: 'person-outline' as const, onPress: () => openAuthor(x.author!, src.id) }] : []),
      ],
      x.name,
    );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen
        options={{ title: 'Comments', headerRight: () => <IconButton icon="globe-outline" label={`Open on ${src.name}`} onPress={() => open(cid ? src.webUrl(remoteId, { number: chapter, title: '', remoteId: cid }) : storyUrl(storyKey))} /> }}
      />
      <FlatList
        data={list.items}
        keyExtractor={(x) => x.id}
        onEndReached={list.loadMore}
        onEndReachedThreshold={0.5}
        onRefresh={list.refresh}
        refreshing={list.refreshing}
        contentContainerStyle={{ paddingBottom: 32 }}
        ListHeaderComponent={
          <View style={{ padding: 16, gap: 12 }}>
            <T serif size={19} weight="600" numberOfLines={2}>
              {title}
            </T>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              {chapters > 1 ? (
                <Chip
                  icon="filter"
                  label={`Chapter ${chapter}`}
                  onPress={() => pickOption('Comments on', Array.from({ length: chapters }, (_, i) => ({ value: i + 1, label: `Chapter ${i + 1}` })), chapter, setChapter)}
                />
              ) : (
                <View />
              )}
              {!!form && <Button small icon="create-outline" title="Write a comment" onPress={() => write()} />}
            </View>
            {!!list.meta?.closed && (
              <T muted size={13} style={{ lineHeight: 19 }}>
                {list.meta.closed}
              </T>
            )}
          </View>
        }
        renderItem={({ item: x }) => (
          <View style={[styles.item, { marginLeft: 16 + Math.min(x.depth, MAX_INDENT) * 14, borderColor: c.border }]}>
            {x.more ? (
              <T size={14} weight="600" style={{ color: c.accent }} onPress={() => open(x.url)}>
                {x.text}
              </T>
            ) : x.removed ? (
              <T muted size={14}>
                {x.text}
              </T>
            ) : (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <T size={14} weight="600" numberOfLines={1} style={{ flex: 1 }}>
                    {x.name}
                    {x.guest ? ' (guest)' : ''}
                  </T>
                  {!!x.at && (
                    <T muted size={12}>
                      {relativeTime(x.at)}
                    </T>
                  )}
                  <IconButton icon="ellipsis-horizontal" label={`More about ${x.name}’s comment`} size={16} onPress={() => menu(x)} />
                </View>
                <T size={15} selectable style={{ lineHeight: 22 }}>
                  {x.text}
                </T>
              </>
            )}
          </View>
        )}
        ListEmptyComponent={
          list.loading ? (
            <Loading label="Loading comments…" />
          ) : list.error ? (
            <ErrorView error={list.error} onRetry={list.refresh} webUrl={storyUrl(storyKey)} />
          ) : (
            <Empty icon="chatbubbles-outline" title="No comments yet" message={form ? 'Be the first to say something nice.' : undefined} />
          )
        }
        ListFooterComponent={list.loadingMore ? <Loading /> : list.error && list.items.length ? <ErrorView error={list.error} onRetry={list.retry} /> : null}
      />
      {writing && !!target && (
        <CommentCompose
          key={draftId}
          draftId={draftId}
          title={answering ? `Reply to ${answering.name}` : chapters > 1 ? `Comment on chapter ${chapter}` : 'Comment'}
          asGuest={target.asGuest}
          maxLength={comments.maxLength}
          problem={problem}
          onSend={send}
          onClose={() => {
            setWriting(false);
            setProblem(undefined);
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { marginRight: 16, paddingVertical: 12, gap: 4, borderTopWidth: StyleSheet.hairlineWidth },
});
