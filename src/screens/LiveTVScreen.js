import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  SectionList,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  AccessibilityInfo,
  Alert,
} from 'react-native';
import { useLiveTV } from '../context/LiveTVContext';
import { useSettings } from '../context/SettingsContext';
import { useA11yFocus } from '../hooks/useA11yFocus';
import * as recorder from '../api/recorder';
import { colors, spacing } from '../theme';

const REC_DURATIONS = [30, 60, 90, 120, 180];

function hhmm(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}h${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function LiveTVScreen({ navigation }) {
  const { channels, source, epgSource, ready, importText, importEpg, programsFor, clear } = useLiveTV();
  const { settings } = useSettings();
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const titleRef = useA11yFocus();

  function needRecorder() {
    if (!settings.recorderToken) {
      Alert.alert('Service non configuré', 'Renseigne le jeton du service dans Réglages → Enregistrement TV.');
      return true;
    }
    return false;
  }

  async function sendRecord(channel, opts, msg) {
    if (needRecorder()) return;
    try {
      await recorder.record(settings, {
        channelUrl: channel.url,
        name: channel.name,
        userAgent: channel.userAgent,
        ...opts,
      });
      AccessibilityInfo.announceForAccessibility(msg);
      Alert.alert('Enregistrement', msg);
    } catch (e) {
      Alert.alert('Enregistrement impossible', e.message || 'Service injoignable.');
    }
  }

  function recordNow(channel) {
    Alert.alert('Enregistrer maintenant', 'Durée ?', [
      ...REC_DURATIONS.map((m) => ({
        text: `${m} min`,
        onPress: () => sendRecord(channel, { durationSec: m * 60 }, `${channel.name} : enregistrement de ${m} min lancé`),
      })),
      { text: 'Annuler', style: 'cancel' },
    ]);
  }

  // Programme le prochain programme (via EPG) : du début à la fin.
  function scheduleNext(channel) {
    const { next } = programsFor(channel.tvgId);
    if (!next || !next.stop) {
      Alert.alert('Guide indisponible', "Pas d'horaires pour cette chaîne (importe un guide EPG).");
      return;
    }
    const durationSec = Math.max(60, Math.round((next.stop - next.start) / 1000));
    sendRecord(
      channel,
      { durationSec, startEpoch: Math.floor(next.start / 1000) },
      `Programmé : ${next.title || channel.name} à ${hhmm(next.start)}`
    );
  }

  function recordDaily(channel) {
    const { now, next } = programsFor(channel.tvgId);
    const prog = now || next;
    const start = prog ? Math.floor(prog.start / 1000) : 0;
    const durationSec = prog && prog.stop ? Math.round((prog.stop - prog.start) / 1000) : 3600;
    sendRecord(
      channel,
      { durationSec, startEpoch: start, repeat: 'daily' },
      `${channel.name} : enregistrement tous les jours programmé`
    );
  }

  function channelActions(channel) {
    const acts = [
      { name: 'Enregistrer maintenant', onPress: () => recordNow(channel) },
      { name: 'Enregistrer tous les jours', onPress: () => recordDaily(channel) },
    ];
    if (channel.tvgId && programsFor(channel.tvgId).next) {
      acts.splice(1, 0, { name: 'Programmer le prochain programme', onPress: () => scheduleNext(channel) });
    }
    return acts;
  }

  function promptImportPlaylist() {
    if (!Alert.prompt) return Alert.alert('Non disponible', "L'import par URL nécessite iOS.");
    Alert.prompt(
      'Importer une playlist',
      "Colle l'adresse (URL) de ta playlist M3U",
      async (url) => {
        if (!url || !url.trim()) return;
        try {
          setBusy(true);
          const text = await (await fetch(url.trim())).text();
          const n = importText(text, 'Playlist IPTV');
          AccessibilityInfo.announceForAccessibility(`${n} chaînes importées`);
        } catch (e) {
          Alert.alert('Import impossible', e.message || 'URL injoignable.');
        } finally {
          setBusy(false);
        }
      },
      'plain-text',
      '',
      'url'
    );
  }

  function promptImportEpg() {
    if (!Alert.prompt) return Alert.alert('Non disponible', "L'import nécessite iOS.");
    Alert.prompt(
      'Importer un guide (EPG)',
      "Colle l'adresse (URL) d'un guide XMLTV",
      async (url) => {
        if (!url || !url.trim()) return;
        try {
          setBusy(true);
          const n = await importEpg(url);
          AccessibilityInfo.announceForAccessibility(`Guide importé pour ${n} chaînes`);
        } catch (e) {
          Alert.alert('Guide impossible', e.message || 'URL injoignable.');
        } finally {
          setBusy(false);
        }
      },
      'plain-text',
      '',
      'url'
    );
  }

  // Regroupe les chaînes par « group-title » (sections), avec filtre.
  const sections = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const kept = f
      ? channels.filter((c) => c.name?.toLowerCase().includes(f) || c.group?.toLowerCase().includes(f))
      : channels;
    const byGroup = {};
    for (const c of kept) {
      const g = c.group || 'Autres';
      (byGroup[g] = byGroup[g] || []).push(c);
    }
    return Object.keys(byGroup)
      .sort((a, b) => a.localeCompare(b))
      .map((g) => ({ title: g, data: byGroup[g] }));
  }, [channels, filter]);

  const totalShown = sections.reduce((s, sec) => s + sec.data.length, 0);

  if (!ready) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
      </View>
    );
  }

  if (!channels.length) {
    return (
      <View style={styles.empty}>
        <Text ref={titleRef} style={styles.title} accessibilityRole="header">
          TV en direct
        </Text>
        <Text style={styles.hint}>
          Importe une playlist IPTV (M3U / M3U8) pour regarder tes chaînes en direct, classées par
          groupe.
          {'\n\n'}Deux façons : coller une URL ci-dessous, ou depuis l'app Fichiers, ouvrir ton
          fichier .m3u avec « Partager » puis « JellyAccess ».
        </Text>
        <Pressable
          style={styles.primaryBtn}
          onPress={promptImportPlaylist}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Importer une playlist M3U depuis une adresse internet"
        >
          <Text style={styles.primaryBtnText} accessible={false}>
            Importer une playlist (URL M3U)
          </Text>
        </Pressable>
        {busy ? <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.lg }} /> : null}
      </View>
    );
  }

  return (
    <SectionList
      style={styles.list}
      contentContainerStyle={styles.content}
      sections={sections}
      keyExtractor={(item, i) => `${item.url}-${i}`}
      initialNumToRender={20}
      windowSize={9}
      removeClippedSubviews
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        <View>
          <Text ref={titleRef} style={styles.title} accessibilityRole="header">
            TV en direct
          </Text>
          <Text style={styles.sourceLine}>
            {source?.name} · {channels.length} chaînes
            {epgSource ? ` · guide actif` : ' · pas de guide'}
          </Text>
          <TextInput
            style={styles.filter}
            value={filter}
            onChangeText={setFilter}
            placeholder="Filtrer par nom ou groupe…"
            placeholderTextColor={colors.textDim}
            accessibilityLabel="Filtrer les chaînes par nom ou groupe"
            autoCorrect={false}
          />
          <View style={styles.rowBtns}>
            <Pressable
              style={styles.smallBtn}
              onPress={() => navigation.navigate('Recordings')}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Voir mes enregistrements"
            >
              <Text style={styles.smallBtnText} accessible={false}>
                Mes enregistrements
              </Text>
            </Pressable>
            <Pressable
              style={styles.smallBtn}
              onPress={promptImportEpg}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Importer un guide des programmes EPG"
            >
              <Text style={styles.smallBtnText} accessible={false}>
                {epgSource ? 'Changer le guide' : 'Importer un guide (EPG)'}
              </Text>
            </Pressable>
            <Pressable
              style={styles.smallBtn}
              onPress={promptImportPlaylist}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Remplacer la playlist par une nouvelle URL"
            >
              <Text style={styles.smallBtnText} accessible={false}>
                Changer de playlist
              </Text>
            </Pressable>
            <Pressable
              style={styles.smallBtn}
              onPress={() =>
                Alert.alert('Supprimer', 'Retirer la playlist et le guide ?', [
                  { text: 'Annuler', style: 'cancel' },
                  { text: 'Supprimer', style: 'destructive', onPress: clear },
                ])
              }
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Supprimer la playlist et le guide"
            >
              <Text style={[styles.smallBtnText, { color: colors.danger }]} accessible={false}>
                Supprimer
              </Text>
            </Pressable>
          </View>
          <Text style={styles.count} accessibilityLiveRegion="polite">
            {totalShown} chaîne{totalShown > 1 ? 's' : ''} dans {sections.length} groupe
            {sections.length > 1 ? 's' : ''}
          </Text>
        </View>
      }
      renderSectionHeader={({ section }) => (
        <Text style={styles.groupHeader} accessibilityRole="header">
          {section.title} ({section.data.length})
        </Text>
      )}
      renderItem={({ item, index }) => {
        const { now, next } = programsFor(item.tvgId);
        const a11y =
          `${item.name}` +
          (now ? `. En ce moment : ${now.title || 'programme'}` : '') +
          (next ? `. Ensuite à ${hhmm(next.start)} : ${next.title || 'programme'}` : '');
        const acts = channelActions(item);
        return (
          <Pressable
            style={styles.channel}
            onPress={() => navigation.navigate('LivePlayer', { index: channels.indexOf(item) })}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={a11y}
            accessibilityHint="Toucher deux fois pour regarder. Actions d'enregistrement dans le rotor."
            accessibilityActions={acts.map((a) => ({ name: a.name, label: a.name }))}
            onAccessibilityAction={(e) => {
              const f = acts.find((a) => a.name === e.nativeEvent.actionName);
              if (f) f.onPress();
            }}
          >
            <Text style={styles.channelName} numberOfLines={2} accessible={false}>
              {item.name}
            </Text>
            {now ? (
              <Text style={styles.epgNow} numberOfLines={1} accessible={false}>
                ● {now.title || 'En cours'}
                {now.stop ? ` (jusqu'à ${hhmm(now.stop)})` : ''}
              </Text>
            ) : null}
            {next ? (
              <Text style={styles.epgNext} numberOfLines={1} accessible={false}>
                Puis {hhmm(next.start)} · {next.title || 'programme'}
              </Text>
            ) : null}
          </Pressable>
        );
      }}
      ListEmptyComponent={<Text style={styles.hint}>Aucune chaîne ne correspond.</Text>}
    />
  );
}

const styles = StyleSheet.create({
  list: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  empty: { flex: 1, backgroundColor: colors.bg, padding: spacing.xl, justifyContent: 'center' },
  title: { color: colors.text, fontSize: 28, fontWeight: '800', marginBottom: spacing.sm },
  hint: { color: colors.textDim, fontSize: 16, lineHeight: 23, marginBottom: spacing.xl },
  sourceLine: { color: colors.textDim, fontSize: 14, marginBottom: spacing.md },
  primaryBtn: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    padding: spacing.lg,
    alignItems: 'center',
    minHeight: 56,
    justifyContent: 'center',
  },
  primaryBtnText: { color: colors.onAccent, fontSize: 18, fontWeight: '700' },
  filter: {
    backgroundColor: colors.surface,
    color: colors.text,
    borderRadius: 10,
    padding: spacing.md,
    fontSize: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rowBtns: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.md },
  smallBtn: { paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center' },
  smallBtnText: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  count: { color: colors.textDim, fontSize: 14, marginTop: spacing.sm, marginBottom: spacing.sm },
  groupHeader: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: '800',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  channel: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 56,
    justifyContent: 'center',
  },
  channelName: { color: colors.text, fontSize: 17, fontWeight: '600' },
  epgNow: { color: colors.success, fontSize: 14, marginTop: 3, fontWeight: '600' },
  epgNext: { color: colors.textDim, fontSize: 13, marginTop: 2 },
});
