// Reading stats (More → Reading stats; src/state/stats.ts): the last seven days as columns, totals, days in a
// row, and the stories that took the most time. All of it stays on the phone.

import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { Empty } from '../components/states';
import { Row, Section, T } from '../components/ui';
import { openStory } from '../features/actions';
import { useLibrary } from '../state/library';
import { updateSettings, useSettings } from '../state/settings';
import { clearStats, summarize, useStats, type Summary, type Totals } from '../state/stats';
import { useTheme } from '../theme';
import { formatFull, formatSpent, pluralize } from '../utils/format';

/** Reading and listening: told apart by everyone, checked for colour blindness on both backgrounds. */
const SERIES = { light: { read: '#257de0', listen: '#f47230' }, dark: { read: '#338ced', listen: '#e76624' } } as const;

const PLOT = 120;
const TOP = 5;

const date = (day: string) => new Date(`${day}T12:00:00`);
const weekday = (day: string, style: 'short' | 'long') => date(day).toLocaleDateString('en-US', { weekday: style });

export default function StatsScreen() {
  const c = useTheme();
  const stats = useStats();
  const keep = useSettings((s) => s.keepStats !== false);
  const sum = useMemo(() => summarize(stats), [stats]);
  const library = useLibrary((s) => s.stories);
  const top = sum.stories.filter((s) => library[s.key]).slice(0, TOP);
  const any = sum.all.read + sum.all.listen > 0;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ paddingBottom: 48 }}>
      <Stack.Screen options={{ title: 'Reading stats' }} />
      {any ? (
        <>
          <Week week={sum.week} total={sum.thisWeek} />
          <Section title="Days in a row" footer="A day counts from a minute of reading or listening. Today only breaks the run once it’s over.">
            <Row title="Now" value={pluralize(sum.streak, 'day')} />
            <Row title="Longest" value={pluralize(sum.best, 'day')} />
          </Section>
          <TotalsSection title="Last 30 days" t={sum.month} />
          {top.length > 0 && (
            <Section title="Most time in the last 30 days">
              {top.map(({ key, ms }) => (
                <Row key={key} title={library[key].title} subtitle={library[key].author?.name} value={formatSpent(ms)} onPress={() => openStory(key)} />
              ))}
            </Section>
          )}
          <TotalsSection title="All time" t={sum.all} />
        </>
      ) : (
        <Empty icon="stats-chart-outline" title="Nothing to show yet" message={keep ? 'Read or listen to a story and your time, words and chapters add up here.' : 'Keeping reading stats is switched off.'} />
      )}
      <Section footer="Only on this phone, and in your library backup. A page left open doesn’t count for more than 3 minutes, and skimming doesn’t count as words read.">
        <Row title="Keep reading stats" right={<Switch value={keep} onValueChange={(v) => updateSettings({ keepStats: v })} accessibilityLabel="Keep reading stats" />} />
        {any && (
          <Row
            title="Delete reading stats"
            destructive
            onPress={() =>
              Alert.alert('Delete reading stats?', 'Your time, words and streaks will be forgotten. Your place in every story stays.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Delete', style: 'destructive', onPress: clearStats },
              ])
            }
          />
        )}
      </Section>
    </ScrollView>
  );
}

function TotalsSection({ title, t }: { title: string; t: Totals }) {
  return (
    <Section title={title}>
      <Row title="Reading" value={formatSpent(t.read)} />
      <Row title="Listening" value={formatSpent(t.listen)} />
      <Row title="Words" value={formatFull(t.words)} />
      <Row title="Chapters finished" value={formatFull(t.chapters)} />
      <Row title="Days with a story" value={formatFull(t.days)} />
    </Section>
  );
}

const spent = (d: Summary['week'][number]) => d.read + d.listen;

/** "25 min reading, 1 h listening" for a day; what the columns show, in words. */
function inWords(d: Summary['week'][number]): string {
  const parts = [d.read ? `${formatSpent(d.read)} reading` : '', d.listen ? `${formatSpent(d.listen)} listening` : ''].filter(Boolean);
  return parts.length ? parts.join(', ') : 'nothing';
}

/** Minutes of the last seven days, reading under listening; a tap on a day shows its figures. */
function Week({ week, total }: { week: Summary['week']; total: Totals }) {
  const c = useTheme();
  const color = SERIES[c.dark ? 'dark' : 'light'];
  const [picked, setPicked] = useState<string>();
  const max = Math.max(...week.map(spent), 60_000);
  const top = week.find((d) => spent(d) === max);
  const shown = week.find((d) => d.day === picked);
  const h = (ms: number) => (ms ? Math.max(2, Math.round((ms / max) * PLOT)) : 0);
  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>
      <T muted size={13}>
        Last 7 days
      </T>
      <T size={30} weight="700" style={{ marginTop: 2 }}>
        {formatSpent(total.read + total.listen)}
      </T>
      <View style={styles.legend}>
        {(['read', 'listen'] as const).map((k) => (
          <View key={k} style={styles.key}>
            <View style={[styles.swatch, { backgroundColor: color[k] }]} />
            <T muted size={13}>
              {k === 'read' ? 'Reading' : 'Listening'}
            </T>
          </View>
        ))}
      </View>
      <View style={[styles.plot, { borderColor: c.border }]}>
        {week.map((d) => (
          <Pressable
            key={d.day}
            onPress={() => setPicked(d.day === picked ? undefined : d.day)}
            accessibilityRole="button"
            accessibilityLabel={`${weekday(d.day, 'long')}: ${inWords(d)}`}
            accessibilityState={{ selected: d.day === picked }}
            style={[styles.slot, d.day === picked && { backgroundColor: c.surfaceAlt }]}
          >
            {(d === top || d.day === picked) && spent(d) > 0 && (
              <T muted size={11} numberOfLines={1} style={{ marginBottom: 3 }}>
                {Math.max(1, Math.round(spent(d) / 60_000))}m
              </T>
            )}
            {d.listen > 0 && <View style={[styles.bar, styles.end, { height: h(d.listen), backgroundColor: color.listen }, d.read > 0 && { marginBottom: 2 }]} />}
            {d.read > 0 && <View style={[styles.bar, !d.listen && styles.end, { height: h(d.read), backgroundColor: color.read }]} />}
          </Pressable>
        ))}
      </View>
      <View style={styles.days} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {week.map((d, i) => (
          <T key={d.day} size={12} center muted={d.day !== picked} weight={d.day === picked ? '700' : undefined} style={{ flex: 1 }}>
            {i === 6 ? 'Today' : weekday(d.day, 'short')}
          </T>
        ))}
      </View>
      {/* The same in figures, for a day or for all of them. */}
      <View style={{ marginTop: 12, gap: 4 }} accessibilityLiveRegion="polite">
        {(shown ? [shown] : week.filter((d) => spent(d) > 0).reverse()).map((d) => (
          <View key={d.day} style={{ flexDirection: 'row', gap: 10 }}>
            <T size={13} weight="600" style={{ width: 84 }}>
              {d === week[6] ? 'Today' : weekday(d.day, 'long')}
            </T>
            <T muted size={13} style={{ flex: 1 }}>
              {inWords(d)}
              {d.words ? ` · ${pluralize(d.words, 'word')}` : ''}
              {d.chapters ? ` · ${pluralize(d.chapters, 'chapter')} finished` : ''}
            </T>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', gap: 16, marginTop: 10 },
  key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  plot: { flexDirection: 'row', height: PLOT + 24, marginTop: 12, borderBottomWidth: 1 },
  slot: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', borderTopLeftRadius: 6, borderTopRightRadius: 6 },
  bar: { width: 22 },
  end: { borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  days: { flexDirection: 'row', marginTop: 6 },
});
