// "Back up library": makes one .ficshelf file with everything that can't be got back from a site
// (src/features/fullBackup.ts) and hands it to the share sheet, to be kept somewhere off this phone.
// The lists alone, as a small .json, stay available as they were.

import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { File, Paths } from 'expo-file-system';
import { Stack } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Switch, View } from 'react-native';
import { toast } from '../components/Sheet';
import { Notice } from '../components/states';
import { Button, haptic, ProgressBar, Row, Section, T } from '../components/ui';
import { backupBytes, makeFullBackup, storiesWithText, type MadeBackup } from '../features/fullBackup';
import { noteBackup } from '../state/lastBackup';
import { exportBackup, useLibrary } from '../state/library';
import { useTheme } from '../theme';
import { errorMessage, formatBytes, formatFull, pluralize } from '../utils/format';

/** At most this many of the parts that couldn't be read are named. */
const NAMED = 8;

export default function BackupScreen() {
  const c = useTheme();
  const stories = useLibrary((s) => s.stories);
  const [downloads, setDownloads] = useState(false);
  const [bytes, setBytes] = useState<number>();
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [made, setMade] = useState<MadeBackup>();
  const [error, setError] = useState<string>();
  const job = useRef<AbortController>(undefined);

  const all = useMemo(() => Object.values(stories), [stories]);
  const kept = useMemo(() => storiesWithText(downloads, all), [downloads, all]);
  const extra = useMemo(() => storiesWithText(true, all).length - storiesWithText(false, all).length, [all]);
  const own = all.filter((s) => s.source === 'local');
  const clipped = own.filter((s) => s.local?.clip).length;

  // Leaving the screen stops the work.
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => {
    let live = true;
    backupBytes(kept)
      .then((n) => live && setBytes(n))
      .catch(() => live && setBytes(undefined));
    return () => {
      live = false;
    };
  }, [kept]);

  const share = async (b: MadeBackup) => {
    try {
      await Sharing.shareAsync(b.uri, { mimeType: 'application/octet-stream', dialogTitle: 'Save library backup', UTI: 'com.ficshelf.backup' });
      // Been through the share sheet: as near as the app can tell to "kept".
      noteBackup(b.began);
    } catch (e) {
      toast(`Couldn’t open the share sheet: ${errorMessage(e)}`, 'error');
    }
  };

  const start = async () => {
    if (job.current) return;
    const ctrl = new AbortController();
    job.current = ctrl;
    setError(undefined);
    setMade(undefined);
    setProgress({ done: 0, total: 0 });
    activateKeepAwakeAsync('backup').catch(() => {});
    try {
      const b = await makeFullBackup({ downloads, signal: ctrl.signal, onProgress: (done, total) => !ctrl.signal.aborted && setProgress({ done, total }) });
      if (ctrl.signal.aborted) return;
      setMade(b);
      haptic('success');
      // Something missing is said before the file is handed over.
      if (!b.left.length) await share(b);
    } catch (e) {
      if (!ctrl.signal.aborted) setError(errorMessage(e));
    } finally {
      deactivateKeepAwake('backup');
      if (job.current === ctrl) job.current = undefined;
      setProgress(undefined);
    }
  };

  const listsOnly = async () => {
    try {
      const file = new File(Paths.cache, 'exports', `ficshelf-lists-${new Date().toISOString().slice(0, 10)}.json`);
      file.create({ intermediates: true, overwrite: true });
      file.write(JSON.stringify(exportBackup(), null, 1));
      await Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: 'Save library lists', UTI: 'public.json' });
    } catch (e) {
      toast(`Backup failed: ${errorMessage(e)}`, 'error');
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ paddingBottom: 48 }}>
      <Stack.Screen options={{ title: 'Back up library' }} />
      <Section
        title="In the backup"
        footer="Stories from FanFiction.net and AO3 can be downloaded again, so their text is left out unless you switch it on. If a site has deleted a story you downloaded, its text is always included. Your logins and settings are never in the file."
      >
        <Row title="Stories in your library" subtitle="With progress, bookmarks, collections, drafts and reading stats" value={formatFull(all.length)} />
        <Row title="Imported and clipped stories" subtitle={`Whole, with their text, pictures and original files${clipped ? ` (${formatFull(clipped)} clipped)` : ''}`} value={formatFull(own.length)} />
        <Row
          title="Downloaded stories too"
          subtitle={extra ? `The text of ${pluralize(extra, 'more story', 'more stories')}` : 'Nothing more is downloaded'}
          right={<Switch value={downloads} disabled={!extra || !!progress} onValueChange={setDownloads} accessibilityLabel="Downloaded stories too" />}
        />
        <Row title="Size before packing" value={bytes == null ? '…' : `about ${formatBytes(bytes)}`} />
      </Section>

      <View style={{ paddingHorizontal: 16, paddingTop: 20, gap: 12 }}>
        {progress ? (
          <>
            <T>{progress.total ? `Packing chapter ${formatFull(progress.done)} of ${formatFull(progress.total)}…` : 'Getting ready…'}</T>
            <ProgressBar value={progress.total ? progress.done / progress.total : 0} />
            <T muted size={13}>
              Keep FicShelf open until it’s done.
            </T>
            <Button title="Cancel" kind="secondary" onPress={() => job.current?.abort()} />
          </>
        ) : (
          <>
            {error && <Notice icon="alert-circle-outline" title="The backup wasn’t made" message={error} />}
            {made && (
              <Notice
                icon={made.left.length ? 'alert-circle-outline' : 'checkmark-circle-outline'}
                title={made.left.length ? 'The backup is made, but some of it is missing' : 'The backup is ready'}
                message={
                  `${made.name} · ${formatBytes(made.bytes)} · ${pluralize(made.stories, 'story', 'stories')}, ${formatFull(made.withText)} with their text (${pluralize(made.chapters, 'chapter')}).` +
                  (made.left.length
                    ? `\n\nCouldn’t be read, so not in the file: ${made.left.slice(0, NAMED).join('; ')}${made.left.length > NAMED ? `; and ${made.left.length - NAMED} more` : ''}.`
                    : ' It’s only safe once you’ve saved it somewhere: iCloud Drive or your Mac.')
                }
              />
            )}
            {made && <Button title="Save or share it" icon="share-outline" onPress={() => share(made)} />}
            <Button title={made ? 'Make it again' : 'Make the backup'} icon="archive-outline" kind={made ? 'secondary' : 'primary'} onPress={start} />
            {!made && (
              <T muted size={13} style={{ lineHeight: 19 }}>
                Save the file somewhere off this phone, such as iCloud Drive or your Mac. To bring it back, open it in FicShelf or use Settings → Restore from backup.
              </T>
            )}
            <Button title="Only the lists, without any text (small)" kind="ghost" onPress={listsOnly} />
          </>
        )}
      </View>
    </ScrollView>
  );
}
