// "Bookmark on AO3…": AO3's bookmark form (notes, tags, private, rec) for one work. An ordinary screen,
// not a modal: iOS shows no sheet or message over one (docs/ui_rules.md §10.5).

import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, ScrollView, Switch, TextInput, View } from 'react-native';
import { showActions, toast } from '../../../components/Sheet';
import { Button, Input, Row, Section, T } from '../../../components/ui';
import { Ao3BookmarkedError, bookmarkWork } from '../../../sources/ao3/account';
import { showAo3Problem } from '../../../sources/ao3/actions';
import { ao3Key } from '../../../sources/ao3/map';
import { patchStory } from '../../../state/library';
import { useTheme } from '../../../theme';

export default function Ao3BookmarkScreen() {
  const c = useTheme();
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>();
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState('');
  const [hidden, setHidden] = useState(false);
  const [rec, setRec] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const said = await bookmarkWork(id, { notes, tags, private: hidden, rec });
      // The library's Favorites are AO3's bookmarks (as after a sync).
      patchStory(ao3Key(id), { favorited: true });
      toast(said, 'success');
      router.back();
    } catch (e) {
      if (e instanceof Ao3BookmarkedError) {
        const { url } = e;
        showActions([{ label: 'Open the bookmark on AO3', icon: 'globe-outline', onPress: () => Linking.openURL(url).catch(() => {}) }], 'Already bookmarked', e.message);
      } else showAo3Problem(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: 'Bookmark on AO3', headerRight: () => <Button small title="Save" onPress={save} loading={saving} /> }} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <View style={{ padding: 16, gap: 12 }}>
          {!!title && (
            <T serif size={19} weight="600">
              {title}
            </T>
          )}
          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder="Notes (optional)"
            placeholderTextColor={c.textMuted}
            accessibilityLabel="Notes"
            multiline
            maxLength={5000}
            textAlignVertical="top"
            style={{ minHeight: 110, backgroundColor: c.surface, color: c.text, borderRadius: 12, padding: 14, fontSize: 16, borderWidth: 1, borderColor: c.border }}
          />
          <Input placeholder="Tags, separated by commas (optional)" accessibilityLabel="Tags" value={tags} onChangeText={setTags} autoCapitalize="none" />
        </View>
        <Section footer="A public bookmark shows on your AO3 profile and on the work’s page.">
          <Row title="Private bookmark" right={<Switch accessibilityLabel="Private bookmark" value={hidden} onValueChange={setHidden} />} />
          <Row title="Recommend (Rec)" right={<Switch accessibilityLabel="Recommend" value={rec} onValueChange={setRec} />} />
        </Section>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
