// "3 things worth a look" on a clipped story's page: what FicShelf noticed looking over its own clips
// (src/features/clipCheck.ts). A tap lists them; each opens its chapter, "It's all fine" puts them away for good.

import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { openReader } from '../features/actions';
import { clipDoubts, doubtsAreFine } from '../features/clips';
import { useQuery } from '../hooks/useQuery';
import type { StoryKey } from '../sources/keys';
import type { LibraryStory } from '../state/library';
import { useTheme } from '../theme';
import { showActions } from './Sheet';
import { T } from './ui';

/** Doubts listed in one sheet; the rest come up once these are dealt with. */
const LISTED = 12;

/** `busy`: chapters are being added right now, so it waits until that's over. */
export function ClipDoubts({ storyKey: key, lib, busy, style }: { storyKey: StoryKey; lib?: LibraryStory; busy?: boolean; style?: StyleProp<ViewStyle> }) {
  const c = useTheme();
  // Chapters added, removed or gone on with change the count or the words: looked over again.
  const { data, refresh } = useQuery(lib?.local?.clip && !busy ? `story:${key}:doubts:${lib.chapters}:${lib.words ?? 0}` : null, () => clipDoubts(key), { staleMs: Infinity });
  if (!data?.length) return null;
  const open = () =>
    showActions(
      [
        ...data.slice(0, LISTED).map((d) => ({ label: `“${d.name}”: ${d.text}`, icon: 'document-text-outline' as const, onPress: () => openReader(key, d.chapter) })),
        { label: data.length > 1 ? 'It’s all fine, don’t show this' : 'It’s fine, don’t show this', icon: 'checkmark-circle-outline', onPress: () => void doubtsAreFine(key, data).then(refresh) },
      ],
      'Worth a look',
      `FicShelf looked over the clipped chapters. The writer may have meant it; if a clip went wrong, Remove last chapter (⋯) takes chapters off the end to clip them again.${data.length > LISTED ? ` The first ${LISTED} of ${data.length}:` : ''}`,
    );
  const label = data.length === 1 ? `Worth a look: “${data[0].name}”. ${data[0].text}` : `${data.length} things worth a look in the clipped chapters`;
  return (
    <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={label} style={[styles.row, { backgroundColor: c.surfaceAlt }, style]}>
      <Ionicons name="alert-circle-outline" size={16} color={c.warning} />
      <T size={13} style={{ flex: 1 }} numberOfLines={3}>
        {label}
      </T>
      <Ionicons name="chevron-forward" size={16} color={c.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12 },
});
