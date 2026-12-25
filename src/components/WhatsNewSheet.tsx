// A one-time "What's new" sheet (settings.whatsNewSeen), with what each release the user hasn't
// seen added: version 7 is clipping off screen and on many more sites; version 6 was the full backup, search inside stories, reading stats and Find on another
// site; version 5 was the Kindle-style look (with Classic one tap away, right there);
// version 4 was background clipping ("Clip the whole story" from a pasted first
// chapter); version 3 was automatic clipping ("Clip & next", "Clip the next chapters"); version 2
// was "Clip this page" for any website; version 1 was AO3, switched on for everyone, so its part
// says what that means, offers the switch right there and points to Settings → Sources.

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Modal, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LOOK_LABELS, lookOf, updateSettings, updateSource, useSettings, type Look } from '../state/settings';
import { useTheme } from '../theme';
import { Button, Segmented, T, type IconName } from './ui';

/** Bump to show the sheet again for a later release (with new content). */
export const WHATS_NEW_VERSION = 7;

function Point({ icon, text, color }: { icon: IconName; text: string; color?: string }) {
  const c = useTheme();
  return (
    <View style={styles.point}>
      <Ionicons name={icon} size={20} color={color ?? c.source.ao3} style={{ marginTop: 1 }} />
      <T size={15} style={{ flex: 1, lineHeight: 21 }}>
        {text}
      </T>
    </View>
  );
}

export function WhatsNewSheet() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const seen = useSettings((s) => s.whatsNewSeen ?? 0);
  const ao3On = useSettings((s) => s.sources.ao3?.enabled !== false);
  const look = useSettings(lookOf);
  if (seen >= WHATS_NEW_VERSION) return null;
  const done = () => updateSettings({ whatsNewSeen: WHATS_NEW_VERSION, onboarded: true });

  const clip = c.source.local;
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={done}>
      <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 22, paddingBottom: insets.bottom + 28 }}>
        <T size={13} weight="600" muted>
          What’s new
        </T>
        <T serif size={28} weight="600" style={{ marginTop: 6, lineHeight: 33 }}>
          Clipping that keeps going
        </T>
        <View style={{ marginTop: 20, gap: 14 }}>
          <Point color={c.text} icon="moon-outline" text="“Clip the whole story” goes on while you use other apps or lock the phone, for as long as iOS allows. A notification tells you when it’s done or needs you. Settings → Clipping turns this off." />
          <Point color={c.text} icon="refresh-outline" text="It gets over trouble by itself: a lost connection, a busy site, a button that does nothing. It asks you only when it has tried everything." />
          <Point color={c.text} icon="globe-outline" text="Many more sites work: chapters over several pages, chapter lists without a Next, text that loads as you scroll, titles in other languages." />
          <Point color={c.text} icon="alert-circle-outline" text="A clipped story’s page says when something looks wrong: a skipped chapter, one that’s cut off, or the same text twice." />
        </View>
        <Button title="Start reading" icon="book-outline" style={{ marginTop: 22 }} onPress={done} />
        <Button
          title="Clip a whole story"
          icon="cut-outline"
          kind="secondary"
          style={{ marginTop: 10 }}
          onPress={() => {
            done();
            router.push({ pathname: '/open', params: { clip: '1' } });
          }}
        />
        {seen < 6 && (
          <>
        <T serif size={24} weight="600" style={{ marginTop: 32, lineHeight: 29 }}>
          Keep it, find it, count it
        </T>
        <View style={{ marginTop: 20, gap: 14 }}>
          <Point color={c.text} icon="archive-outline" text="Back up everything: More → Back up library makes one file with your whole library, imported and clipped stories included. Save it to iCloud Drive or your Mac; open it in FicShelf to bring it all back." />
          <Point color={c.text} icon="search-outline" text="Search inside stories: find a line you remember in anything saved on this phone (More)." />
          <Point color={c.text} icon="stats-chart-outline" text="Reading stats: time, words and days in a row, on this phone only. They start today (More)." />
          <Point color={c.text} icon="swap-horizontal-outline" text="Find on another site: a story’s ⋯ menu looks for it on FanFiction.net or AO3 and brings your place along." />
          <Point color={c.text} icon="notifications-outline" text="New chapters are listed by the day they came." />
        </View>
        <Button
          title="Back up now"
          icon="archive-outline"
          kind="secondary"
          style={{ marginTop: 10 }}
          onPress={() => {
            done();
            router.push('/backup');
          }}
        />
          </>
        )}
        {seen < 5 && (
          <>
            <T serif size={24} weight="600" style={{ marginTop: 32, lineHeight: 29 }}>
              A calmer FicShelf
            </T>
            <T muted size={15} style={{ marginTop: 8, lineHeight: 21 }}>
              FicShelf has a new look, made for reading: covers first, white space, one colour, and a page that fills the screen.
            </T>
            <View style={{ marginTop: 20, gap: 14 }}>
              <Point color={c.text} icon="home-outline" text="Home opens on the story you’re reading, with rows for new chapters, stories clipping and ones you added." />
              <Point color={c.text} icon="library-outline" text="The Library is a shelf of covers (or a list), with one row of filters. Stories without a cover get one made from their title." />
              <Point color={c.text} icon="book-outline" text="In the reader, tap the middle to show the controls and the edges to turn the page. Aa changes the page colour, size and font." />
              <Point color={c.text} icon="compass-outline" text="Four tabs: Home, Library, Discover (search and the sites’ catalogues) and More. New chapters are on Home and in the Library’s New filter." />
            </View>
            <View style={[styles.card, { backgroundColor: c.surfaceAlt, borderColor: c.border, flexDirection: 'column', alignItems: 'stretch' }]}>
              <T size={15} weight="600">
                Look
              </T>
              <T muted size={13} style={{ marginTop: 2, marginBottom: 10 }}>
                Prefer how it was? Pick Classic, here or any time in Settings → Appearance → Look. Nothing in your library changes.
              </T>
              <Segmented value={look} onChange={(v: Look) => updateSettings({ look: v })} options={(['kindle', 'classic'] as const).map((v) => ({ value: v, label: LOOK_LABELS[v] }))} />
            </View>
          </>
        )}
        {seen < 4 && (
          <>
            <T size={22} weight="800" style={{ marginTop: 32 }}>
              Clip a whole story, in the background
            </T>
            <T muted size={15} style={{ marginTop: 8, lineHeight: 21 }}>
              Paste a story’s first chapter and FicShelf clips it and every chapter after it by itself while you read. Nothing to tap per chapter.
            </T>
            <View style={{ marginTop: 20, gap: 14 }}>
              <Point color={clip} icon="link-outline" text="Library → + → Clip a whole story, paste the first chapter’s address, tap Clip the whole story. The story appears under Imported and fills in." />
              <Point
                color={clip}
                icon="hand-left-outline"
                text="If the site wants you to log in, unlock a chapter or check you’re human, a banner asks you. Deal with it on the page, tap Continue, and clipping goes on."
              />
              <Point
                color={clip}
                icon="phone-portrait-outline"
                text="It works on any screen, and off screen for as long as iOS allows. When iOS stops it, it goes on by itself when you open FicShelf again, even after a restart."
              />
              <Point color={clip} icon="layers-outline" text="Library → + → Clipping in the background shows every story being clipped, with Pause and Stop. A clipped story’s ⋯ menu gets new chapters the same way." />
            </View>
            <Button
              title="Clip a whole story"
              icon="cut-outline"
              kind="secondary"
              style={{ marginTop: 22 }}
              onPress={() => {
                done();
                router.push({ pathname: '/open', params: { clip: '1' } });
              }}
            />
          </>
        )}
        {seen < 3 && (
          <>
            <T size={22} weight="800" style={{ marginTop: 32 }}>
              Clipping, hands-free
            </T>
            <T muted size={15} style={{ marginTop: 8, lineHeight: 21 }}>
              FicShelf can now press a site’s Next for you, so a long story comes in without a tap per chapter.
            </T>
            <View style={{ marginTop: 20, gap: 14 }}>
              <Point
                color={clip}
                icon="play-forward-outline"
                text="Clip & next: once a story is being clipped, one tap saves the chapter and opens the next. Turn on “save without asking” in its preview to skip the preview when nothing looks odd."
              />
              <Point
                color={clip}
                icon="albums-outline"
                text="Clip the next chapters: from the ⋯ next to Clip, or the story’s ⋯ menu. Pick how many; FicShelf clips them one by one at a reader’s pace (Settings → Clipping), with Pause and Stop."
              />
              <Point
                color={clip}
                icon="hand-left-outline"
                text="It stops at locked or paid chapters, log-ins and “are you human” checks: you deal with them on the page, then tap Continue. FicShelf never buys, unlocks or solves anything."
              />
              <Point
                color={clip}
                icon="phone-portrait-outline"
                text="Runs keep the screen on and pause when you leave the app. Some sites’ terms don’t allow copying or automated reading: it’s your call."
              />
            </View>
          </>
        )}
        {seen < 2 && (
          <>
            <T size={22} weight="800" style={{ marginTop: 32 }}>
              Clip chapters from any website
            </T>
            <T muted size={15} style={{ marginTop: 8, lineHeight: 21 }}>
              Reading on a site FicShelf doesn’t know? Open its page in FicShelf’s browser and tap Clip: the chapter becomes a story in your library.
            </T>
            <View style={{ marginTop: 20, gap: 14 }}>
              <Point color={clip} icon="globe-outline" text="Library → + → Clip from a web page, then paste the chapter’s address. Log in there if the site needs it." />
              <Point color={clip} icon="cut-outline" text="When the chapter shows, tap Clip. Check the preview and save it as a new story, or as the next chapter of one you clipped before." />
              <Point
                color={clip}
                icon="airplane-outline"
                text="Clipped chapters read offline and play as audiobooks, like imported files. Only the text is kept (no pictures), on this phone only: Settings → Back up library keeps a copy."
              />
            </View>
          </>
        )}
        {seen < 1 && <Ao3News ao3On={ao3On} done={done} />}
        <Button title="Done" kind="ghost" style={{ marginTop: 6 }} onPress={done} />
      </ScrollView>
    </Modal>
  );
}

/** Version 1's news, for someone who never saw it. */
function Ao3News({ ao3On, done }: { ao3On: boolean; done: () => void }) {
  const c = useTheme();
  return (
    <>
      <T size={22} weight="800" style={{ marginTop: 32 }}>
        Archive of Our Own is here
      </T>
      <T muted size={15} style={{ marginTop: 8, lineHeight: 21 }}>
        FicShelf now reads AO3 as well as FanFiction.net, side by side in one library.
      </T>

      <View style={{ marginTop: 20, gap: 14 }}>
        <Point
          icon="compass-outline"
          text="Browse AO3’s fandoms by medium, or search works with AO3’s filters. Switch sites with the chips at the top of Browse and Search."
        />
        <Point icon="book-outline" text="Read works with their tags, series and authors’ notes (tap a note’s label to fold it away)." />
        <Point
          icon="cloud-download-outline"
          text="Add works to your library and collections, download them for offline reading in one go, and listen to them as audiobooks."
        />
        <Point icon="notifications-outline" text="New chapters of AO3 works in your library show up in Updates, checked 20 works at a time." />
        <Point
          icon="eye-off-outline"
          text="Works rated Mature, Explicit or Not Rated ask before opening. Works only for logged-in AO3 users open on AO3 for now: logging in comes later."
        />
      </View>

      <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
        <View style={{ flex: 1 }}>
          <T size={16} weight="600">
            AO3
          </T>
          <T muted size={13} style={{ marginTop: 2 }}>
            {ao3On ? 'On. Turn it off any time in Settings → Sources.' : 'Off. AO3 links and works stay hidden.'}
          </T>
        </View>
        <Switch value={ao3On} onValueChange={(v) => updateSource('ao3', { enabled: v })} accessibilityLabel="AO3" />
      </View>

      <T faint size={12} style={{ marginTop: 12, lineHeight: 17 }}>
        FicShelf is unofficial and not affiliated with AO3 or the Organization for Transformative Works. Works are loaded from archiveofourown.org, one polite
        request at a time, and stay on this device.
      </T>

      {ao3On && (
        <Button
          title="Browse AO3"
          icon="compass-outline"
          style={{ marginTop: 22 }}
          onPress={() => {
            updateSettings({ browseSource: 'ao3' });
            done();
            router.navigate('/');
          }}
        />
      )}
      <Button
        title="Settings → Sources"
        kind="secondary"
        icon="settings-outline"
        style={{ marginTop: 10 }}
        onPress={() => {
          done();
          router.push('/settings');
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  point: { flexDirection: 'row', gap: 12 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 24, padding: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
});
