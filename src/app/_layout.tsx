import '../launch';
import { useFonts } from 'expo-font';
import * as Notifications from 'expo-notifications';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { AppState, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BridgeBanner } from '../components/BridgeBanner';
import { ClipBanner } from '../components/ClipBanner';
import { guarded } from '../components/ScreenGuard';
import { MigrationFailed } from '../components/MigrationFailed';
import { MiniPlayer } from '../components/MiniPlayer';
import { useMiniPlayerInset } from '../components/miniPlayerLayout';
import { SheetHost } from '../components/Sheet';
import { WhatsNewSheet } from '../components/WhatsNewSheet';
import { migrationStatus } from '../db/kv';
import { sweepImports } from '../features/importFiles';
import { sweepPictures } from '../features/pictures';
import { checkForUpdates, configureBackgroundChecks, dueSources } from '../features/updates';
import { bridge } from '../net/bridge';
import { clearImageCache } from '../net/images';
import { invalidate } from '../hooks/useQuery';
import { BridgeHost } from '../net/BridgeHost';
import { ClipHost } from '../net/ClipHost';
import { normalizeKey } from '../sources/keys';
import { reloadLibrary } from '../state/library';
import { lookOf, settingsStore } from '../state/settings';
import { flushStats, startStats } from '../state/stats';
import { SERIF, useTheme } from '../theme';

// Literata (assets/fonts, SIL OFL 1.1) under its PostScript names (SERIF). Bundled files: loading
// takes a moment at launch and needs no network; until then titles show in the system serif.
const FONTS = {
  [SERIF.regular]: require('../../assets/fonts/Literata-Regular.ttf'),
  [SERIF.italic]: require('../../assets/fonts/Literata-Italic.ttf'),
  [SERIF.semibold]: require('../../assets/fonts/Literata-SemiBold.ttf'),
  [SERIF.bold]: require('../../assets/fonts/Literata-Bold.ttf'),
};

// A screen opened from outside (a file sent with "Open in FicShelf", a ficshelf:// link) sits on top
// of the tabs, so closing it lands somewhere.
export const unstable_settings = { initialRouteName: '(tabs)' };

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

/** `enabled` is false while MigrationFailed is shown (there's no navigator to route into then). */
function useNotificationRouting(enabled: boolean) {
  useEffect(() => {
    if (Platform.OS === 'web' || !enabled) return;
    const go = (data: Record<string, unknown> | undefined) => {
      // `{ storyKey }` now; notifications delivered by an older build carry `{ storyId }` (FFN).
      const key = normalizeKey(data?.storyKey) ?? normalizeKey(data?.storyId);
      if (key) router.push({ pathname: '/story/[id]', params: { id: key } });
      // Kindle-style: the list of new chapters is a pushed screen (Updates isn't a tab there).
      else if (data?.screen === 'clips') router.push('/clips');
      else if (data?.screen === 'updates') router.push(lookOf() === 'kindle' ? '/new-chapters' : '/updates');
    };
    Notifications.getLastNotificationResponseAsync().then((r) => r && go(r.notification.request.content.data));
    const sub = Notifications.addNotificationResponseReceivedListener((r) => go(r.notification.request.content.data));
    return () => sub.remove();
  }, [enabled]);
}

/** Once per launch: clears what imports leave behind (Inbox copies, unfinished imports). */
function useImportSweep(enabled: boolean) {
  useEffect(() => {
    if (Platform.OS === 'web' || !enabled) return;
    sweepImports().catch(() => {});
    sweepPictures();
  }, [enabled]);
}

/** Reading stats: listening and finished chapters while the app runs; saved whenever it leaves the screen. */
function useStatsKeeping(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const stop = startStats();
    const sub = AppState.addEventListener('change', (s) => s !== 'active' && flushStats());
    return () => {
      stop();
      sub.remove();
    };
  }, [enabled]);
}

/** iOS closes an app that keeps too much: when it warns, what can be had again goes. */
function useMemoryCare() {
  useEffect(() => {
    const sub = AppState.addEventListener('memoryWarning', () => {
      clearImageCache();
      invalidate('');
      bridge.rest();
    });
    return () => sub.remove();
  }, []);
}

function useAutoChecks() {
  useEffect(() => {
    configureBackgroundChecks();
    let last = 0;
    const maybeCheck = async () => {
      const st = settingsStore.get();
      if (!st.checkOnLaunch || Date.now() - last < 60_000) return;
      // Each site is due on its own clock: a check that could only reach AO3 doesn't put off
      // FanFiction.net's.
      const due = dueSources();
      if (!due.length) return;
      last = Date.now();
      // FanFiction.net needs its hidden browser; AO3 is checked even when that never comes up.
      const ready = !due.includes('ffn') || (await bridge.waitReady(30000));
      const sources = ready ? due : due.filter((id) => id !== 'ffn');
      if (sources.length) checkForUpdates({ quiet: true, sources }).catch(() => {});
    };
    maybeCheck();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && maybeCheck());
    return () => sub.remove();
  }, []);
}

export default function RootLayout() {
  const c = useTheme();
  const playerInset = useMiniPlayerInset();
  const [migration, setMigration] = useState(migrationStatus);
  useFonts(FONTS);
  // Kindle-style: back arrows and header buttons in ink; the navy is for primary buttons and links.
  const tint = c.look === 'kindle' ? c.text : c.accent;
  useNotificationRouting(migration.ok);
  useImportSweep(migration.ok);
  useAutoChecks();
  useMemoryCare();
  useStatsKeeping(migration.ok);

  const navTheme = {
    ...(c.dark ? DarkTheme : DefaultTheme),
    colors: {
      ...(c.dark ? DarkTheme : DefaultTheme).colors,
      primary: tint,
      background: c.bg,
      card: c.surface,
      text: c.text,
      border: c.border,
    },
  };

  if (!migration.ok) {
    return (
      <SafeAreaProvider>
        <StatusBar style={c.dark ? 'light' : 'dark'} />
        <MigrationFailed
          status={migration}
          onFixed={() => {
            reloadLibrary();
            setMigration(migrationStatus());
          }}
        />
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <ThemeProvider value={navTheme}>
        <View style={{ flex: 1, backgroundColor: c.bg }}>
          <StatusBar style={c.dark ? 'light' : 'dark'} />
          <Stack
            screenLayout={guarded}
            screenOptions={{
              headerTintColor: tint,
              headerTitleStyle: { color: c.text },
              headerStyle: { backgroundColor: c.surface },
              // Leave room for the floating mini player (tab screens handle it in the tab layout).
              contentStyle: { backgroundColor: c.bg, paddingBottom: playerInset },
              headerBackButtonDisplayMode: 'minimal',
            }}
          >
            <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Home', contentStyle: { backgroundColor: c.bg } }} />
            <Stack.Screen name="read/[id]" options={{ headerShown: false, gestureEnabled: true }} />
            <Stack.Screen name="login" options={{ presentation: 'modal', title: 'Log in' }} />
            <Stack.Screen name="review/[id]" options={{ presentation: 'modal', title: 'Write a review' }} />
            <Stack.Screen name="messages/compose" options={{ presentation: 'modal', title: 'New message' }} />
            <Stack.Screen name="open" options={{ presentation: 'modal', title: 'Open link' }} />
            <Stack.Screen name="import" options={{ presentation: 'modal', title: 'Import' }} />
            <Stack.Screen name="find-text" options={{ title: 'Search inside stories' }} />
            <Stack.Screen name="stats" options={{ title: 'Reading stats' }} />
            <Stack.Screen name="elsewhere" options={{ title: 'Find on another site' }} />
            <Stack.Screen name="backup" options={{ title: 'Back up library' }} />
            <Stack.Screen name="restore" options={{ presentation: 'modal', title: 'Restore' }} />
            <Stack.Screen name="help/share" options={{ title: 'Send links from Safari' }} />
            <Stack.Screen name="clips" options={{ title: 'Clipping' }} />
            <Stack.Screen name="find" options={{ title: 'Search' }} />
            <Stack.Screen name="new-chapters" options={{ title: 'New chapters' }} />
            <Stack.Screen name="fanfiction-account" options={{ title: 'FanFiction.net account' }} />
            <Stack.Screen name="listen" options={{ title: 'Now listening' }} />
            <Stack.Screen name="ao3/works" options={{ title: 'AO3' }} />
            <Stack.Screen name="ao3/fandoms/[medium]" options={{ title: 'Fandoms' }} />
            <Stack.Screen name="ao3/series/[id]" options={{ title: 'Series' }} />
            <Stack.Screen name="ao3/user/[name]" options={{ title: 'Creator' }} />
            <Stack.Screen name="ao3/bookmark/[id]" options={{ title: 'Bookmark on AO3' }} />
            <Stack.Screen name="ao3/mine/[list]" options={{ title: 'AO3' }} />
            <Stack.Screen name="comments/[key]" options={{ title: 'Comments' }} />
          </Stack>
          <BridgeHost />
          <ClipHost />
          <MiniPlayer />
          <BridgeBanner />
          <ClipBanner />
          <SheetHost />
          <WhatsNewSheet />
        </View>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
