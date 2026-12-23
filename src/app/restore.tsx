// Restoring a backup: a .ficshelf file (or the lists-only .json) picked in Settings or opened with "Open in
// FicShelf". It says what's in the file first and changes nothing until the user taps Restore. Opened with
// a ticket (importHandoff.ts), never a path, like the import screen; the copy made for it is deleted.

import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Empty, Loading, Notice } from '../components/states';
import { Button, haptic, ProgressBar, Row, Section, T } from '../components/ui';
import { openBackup, type OpenedBackup, type Restored } from '../features/fullBackup';
import { deleteImportCopy } from '../features/importFiles';
import { filesFor, release } from '../features/importHandoff';
import { useTheme } from '../theme';
import { errorMessage, formatDate, formatFull, pluralize } from '../utils/format';

const NAMED = 8;

export default function RestoreScreen() {
  const { open } = useLocalSearchParams<{ open?: string }>();
  // Another backup opened while this screen is up starts afresh.
  return <Restore key={open ?? ''} ticket={open} />;
}

function Restore({ ticket }: { ticket?: string }) {
  const c = useTheme();
  const [file] = useState(() => filesFor(ticket)[0]);
  const [backup, setBackup] = useState<OpenedBackup>();
  const [error, setError] = useState<string>();
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [result, setResult] = useState<Restored>();
  const busy = useRef(false);

  useEffect(() => {
    if (!file) return;
    let live = true;
    let opened: OpenedBackup | undefined;
    const tidy = () => {
      opened?.close();
      release(ticket);
      deleteImportCopy(file.uri);
    };
    openBackup(file.uri)
      .then((b) => {
        opened = b;
        if (live) setBackup(b);
        else tidy();
      })
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
      // A restore that's still going needs the file; it tidies up when it ends.
      if (!busy.current) tidy();
    };
  }, [file, ticket]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const restore = async () => {
    if (!backup || busy.current) return;
    busy.current = true;
    setProgress({ done: 0, total: backup.chapters });
    activateKeepAwakeAsync('backup').catch(() => {});
    try {
      setResult(await backup.restore((done, total) => setProgress({ done, total })));
      haptic('success');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      deactivateKeepAwake('backup');
      busy.current = false;
      setProgress(undefined);
      release(ticket);
      deleteImportCopy(file.uri);
    }
  };

  let body;
  if (!file) body = <Empty icon="archive-outline" title="No backup to restore" message="Choose one with Settings → Restore from backup, or open a .ficshelf file from Files." />;
  else if (error) body = <Empty icon="alert-circle-outline" title="Can’t restore this file" message={error} />;
  else if (!backup) body = <Loading label="Looking into the backup…" />;
  else if (result) {
    body = (
      <View style={{ padding: 16, gap: 14 }}>
        <Notice
          icon={result.failed.length ? 'alert-circle-outline' : 'checkmark-circle-outline'}
          title={result.failed.length ? 'Restored, except for some stories' : 'Your library is back'}
          message={
            `${pluralize(result.stories, 'story', 'stories')} from the backup ${result.stories === 1 ? 'is' : 'are'} in your library` +
            (backup.full ? `; the text of ${formatFull(result.added)} was put on this phone.` : '.') +
            (result.failed.length
              ? `\n\nThe text of these couldn’t be read from the file: ${result.failed.slice(0, NAMED).map((t) => `“${t}”`).join(', ')}${result.failed.length > NAMED ? ` and ${result.failed.length - NAMED} more` : ''}. Keep the backup file, and try another copy of it if you have one.`
              : '')
          }
        />
        <Button title="Done" onPress={close} />
      </View>
    );
  } else {
    body = (
      <>
        <Section title="In this backup" footer={backup.full ? 'Restoring adds to your library. Stories already on this phone keep their text, and your place comes from whichever was read last.' : 'This file holds lists only: imported and clipped stories’ text isn’t in it. Restoring adds to your library.'}>
          {backup.exportedAt != null && <Row title="Made on" value={formatDate(backup.exportedAt / 1000)} />}
          <Row title="Stories" value={formatFull(backup.stories)} />
          {backup.full && <Row title="With their text" subtitle={`${pluralize(backup.chapters, 'chapter')}, ${formatFull(backup.isNew)} of these stories not on this phone`} value={formatFull(backup.withText)} />}
          <Row title="Bookmarks" value={formatFull(backup.bookmarks)} />
          <Row title="Collections" value={formatFull(backup.collections)} />
        </Section>
        <View style={{ padding: 16, paddingTop: 20, gap: 12 }}>
          {progress ? (
            <>
              <T>{progress.total ? `Restoring chapter ${formatFull(progress.done)} of ${formatFull(progress.total)}…` : 'Restoring…'}</T>
              <ProgressBar value={progress.total ? progress.done / progress.total : 0} />
              <T muted size={13}>
                Keep FicShelf open until it’s done.
              </T>
            </>
          ) : (
            <>
              <Button title="Restore" icon="download-outline" onPress={restore} />
              <Button title="Cancel" kind="ghost" onPress={close} />
            </>
          )}
        </View>
      </>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ paddingBottom: 48, flexGrow: 1 }}>
      <Stack.Screen options={{ title: 'Restore', gestureEnabled: !progress }} />
      {body}
    </ScrollView>
  );
}
