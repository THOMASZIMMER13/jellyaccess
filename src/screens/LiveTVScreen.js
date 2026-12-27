import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  AccessibilityInfo,
  Alert,
} from 'react-native';
import { useLiveTV } from '../context/LiveTVContext';
import { useSettings } from '../context/SettingsContext';
import { usePrompt } from '../context/PromptContext';
import { useActionMenu } from '../context/ActionMenuContext';
import { rotorActions, runRotorAction } from '../utils/rotorActions';
import { tapFeedback } from '../utils/haptics';
import { useScreenFocus } from '../hooks/useA11yFocus';
import * as recorder from '../api/recorder';
import { colors, spacing, moreActionsHint, ui } from '../theme';

const REC_DURATIONS = [30, 60, 90, 120, 180];

function hhmm(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}h${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function LiveTVScreen({ navigation }) {
  const {
    playlists,
    active,
    channels,
    groups,
    epgSource,
    ready,
    importFromUrl,
    importEpg,
    switchPlaylist,
    removePlaylist,
    programsFor,
    upcomingFor,
  } = useLiveTV();
  const { settings } = useSettings();
  const prompt = usePrompt();
  const showActionMenu = useActionMenu();
  const [filter, setFilter] = useState('');
  const [group, setGroup] = useState(null); // groupe choisi (null = tous)
  const [panel, setPanel] = useState(null); // 'playlists' | 'groups' | null
  const [busy, setBusy] = useState(false);
  // Focus TalkBack : bouton de la playlist à l'ouverture, chaîne ouverte au retour.
  const { titleRef, refFor, markOpened } = useScreenFocus();

  // --- Enregistrement ---
  // Vérification commune (adresse locale ou distante + jeton), partagée avec le lecteur.
  function needRecorder() {
    if (!recorder.isRecorderConfigured(settings)) {
      Alert.alert('Service non configuré', recorder.RECORDER_NOT_CONFIGURED_MESSAGE);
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
      // L'alerte est lue par TalkBack : pas d'annonce en plus (doublon).
      Alert.alert('Enregistrement', msg);
    } catch (e) {
      Alert.alert('Enregistrement impossible', e.message || 'Service injoignable.');
    }
  }

  async function customDuration(channel) {
    const val = await prompt({
      title: 'Durée personnalisée',
      message: 'Nombre de minutes',
      keyboardType: 'number-pad',
    });
    if (val == null) return;
    const m = parseInt(String(val).replace(/[^0-9]/g, ''), 10);
    if (!m || m < 1) return Alert.alert('Durée invalide', 'Saisis un nombre de minutes.');
    sendRecord(channel, { durationSec: m * 60 }, `${channel.name} : enregistrement de ${m} min lancé`);
  }

  function recordNow(channel) {
    Alert.alert('Enregistrer maintenant', 'Durée ?', [
      ...REC_DURATIONS.map((m) => ({
        text: `${m} min`,
        onPress: () => sendRecord(channel, { durationSec: m * 60 }, `${channel.name} : enregistrement de ${m} min lancé`),
      })),
      { text: 'Durée personnalisée…', onPress: () => customDuration(channel) },
      { text: 'Annuler', style: 'cancel' },
    ]);
  }

  // Programmer un enregistrement : choisir parmi les prochains programmes (EPG).
  function scheduleRecord(channel) {
    const up = upcomingFor(channel.tvgId, 5);
    if (!up.length) {
      Alert.alert(
        'Programmation impossible',
        "Aucun programme à venir pour cette chaîne. Importe un guide EPG pour pouvoir programmer."
      );
      return;
    }
    Alert.alert('Programmer un enregistrement', 'Quel programme ?', [
      ...up.map((p) => ({
        text: `${hhmm(p.start)} — ${p.title || 'programme'}`,
        onPress: () => {
          const durationSec = p.stop ? Math.max(60, Math.round((p.stop - p.start) / 1000)) : 3600;
          sendRecord(
            channel,
            { durationSec, startEpoch: Math.floor(p.start / 1000) },
            `Programmé : ${p.title || channel.name} à ${hhmm(p.start)}`
          );
        },
      })),
      { text: 'Annuler', style: 'cancel' },
    ]);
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
    return [
      { name: 'Enregistrer maintenant', onPress: () => recordNow(channel) },
      { name: 'Programmer un enregistrement', onPress: () => scheduleRecord(channel) },
      { name: 'Enregistrer tous les jours', onPress: () => recordDaily(channel) },
    ];
  }

  // --- Imports ---
  // Un import en cours est annulé si l'écran est quitté : pas d'alerte ni
  // d'annonce sur un écran qui n'est plus affiché.
  const importAbortRef = useRef(null);
  useEffect(() => () => importAbortRef.current?.abort(), []);
  function startImport() {
    importAbortRef.current?.abort();
    const controller = new AbortController();
    importAbortRef.current = controller;
    return controller.signal;
  }

  async function promptImportPlaylist() {
    const url = await prompt({
      title: 'Importer une playlist',
      message: "Colle l'adresse (URL) d'une playlist M3U",
      keyboardType: 'url',
    });
    if (!url || !url.trim()) return;
    const signal = startImport();
    try {
      setBusy(true);
      // Délai maximal, code HTTP et format M3U vérifiés par le contexte.
      const n = await importFromUrl(url, `Playlist ${playlists.length + 1}`, { signal });
      if (signal.aborted) return;
      setPanel(null);
      AccessibilityInfo.announceForAccessibility(`${n} chaînes importées`);
    } catch (e) {
      if (e?.aborted || signal.aborted) return; // écran quitté : rien à dire
      Alert.alert('Import impossible', e.message || 'URL injoignable.');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  async function promptImportEpg() {
    const url = await prompt({
      title: 'Importer un guide (EPG)',
      message: "Colle l'adresse (URL) d'un guide XMLTV",
      keyboardType: 'url',
    });
    if (!url || !url.trim()) return;
    const signal = startImport();
    try {
      setBusy(true);
      const n = await importEpg(url, { signal });
      if (signal.aborted) return;
      AccessibilityInfo.announceForAccessibility(`Guide importé pour ${n} chaînes`);
    } catch (e) {
      if (e?.aborted || signal.aborted) return; // écran quitté : rien à dire
      Alert.alert('Guide impossible', e.message || 'URL injoignable.');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  function confirmDeletePlaylist() {
    if (!active) return;
    Alert.alert('Supprimer la playlist', `Supprimer « ${active.name} » ?`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: () => {
          removePlaylist(active.id);
          setPanel(null);
          setGroup(null);
          AccessibilityInfo.announceForAccessibility('Playlist supprimée');
        },
      },
    ]);
  }

  // Actions TalkBack sur le nom de la playlist.
  const playlistActions = useMemo(() => {
    const acts = [];
    playlists
      .filter((p) => p.id !== active?.id)
      .forEach((p) => acts.push({ name: `Basculer vers ${p.name}`, onPress: () => doSwitch(p.id) }));
    acts.push({ name: 'Importer une autre playlist', onPress: promptImportPlaylist });
    acts.push({ name: 'Supprimer cette playlist', onPress: confirmDeletePlaylist });
    return acts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlists, active]);

  function doSwitch(id) {
    switchPlaylist(id);
    setGroup(null);
    setPanel(null);
    const p = playlists.find((x) => x.id === id);
    AccessibilityInfo.announceForAccessibility(`Playlist ${p?.name || ''}`);
  }

  function pickGroup(g) {
    setGroup(g);
    setPanel(null);
    AccessibilityInfo.announceForAccessibility(g ? `Groupe ${g}` : 'Tous les groupes');
  }

  // Chaînes affichées (filtre groupe + texte).
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return channels.filter(
      (c) =>
        (!group || (c.group || 'Autres') === group) &&
        (!f || c.name?.toLowerCase().includes(f) || c.group?.toLowerCase().includes(f))
    );
  }, [channels, group, filter]);

  // Rang de chaque chaîne dans la playlist complète (calculé une fois) : sert
  // de clé de liste, de clé de focus et d'index pour le lecteur, au lieu d'un
  // `channels.indexOf` par ligne affichée.
  const channelIndex = useMemo(() => {
    const m = new Map();
    channels.forEach((c, i) => m.set(c, i));
    return m;
  }, [channels]);

  // Nombre de chaînes par groupe pour le menu (un seul passage sur la liste).
  const groupCounts = useMemo(() => {
    const counts = {};
    for (const c of channels) {
      const g = c.group || 'Autres';
      counts[g] = (counts[g] || 0) + 1;
    }
    return counts;
  }, [channels]);

  // Nombre de chaînes annoncé 600 ms après la DERNIÈRE frappe dans le filtre
  // (et non à chaque lettre), seulement si le filtre a réellement changé.
  const shownCount = shown.length;
  const lastFilterRef = useRef(filter);
  useEffect(() => {
    if (lastFilterRef.current === filter) return undefined;
    const t = setTimeout(() => {
      lastFilterRef.current = filter;
      AccessibilityInfo.announceForAccessibility(
        `${shownCount} chaîne${shownCount > 1 ? 's' : ''}${group ? ` dans ${group}` : ''}`
      );
    }, 600);
    return () => clearTimeout(t);
  }, [filter, shownCount, group]);

  if (!ready) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loadingText} accessibilityLiveRegion="polite">
          Chargement des chaînes…
        </Text>
      </View>
    );
  }

  // Aucune playlist encore importée.
  if (!playlists.length) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>
          Importe une playlist IPTV (M3U / M3U8) pour regarder tes chaînes en direct.
          {'\n\n'}Deux façons : coller une URL ci-dessous, ou, depuis ton gestionnaire de
          fichiers, ouvrir le fichier .m3u avec JellyAccess.
        </Text>
        <Pressable
          style={styles.primaryBtn}
          onPress={promptImportPlaylist}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Importer une playlist M3U depuis une adresse internet"
        >
          <Text style={styles.primaryBtnText} accessible={false}>Importer une playlist (URL M3U)</Text>
        </Pressable>
        {busy ? (
          <View style={styles.busy}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.loadingText} accessibilityLiveRegion="polite">
              Import en cours…
            </Text>
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={shown}
      // Clé = rang dans la playlist : stable quand le filtre change (l'index
      // dans la liste filtrée, lui, se décalait), unique même si deux
      // chaînes partagent la même adresse.
      keyExtractor={(item) => `chaine:${channelIndex.get(item)}`}
      initialNumToRender={20}
      windowSize={9}
      // Pas de removeClippedSubviews : il détache les lignes hors écran, ce qui
      // peut bloquer le balayage TalkBack en fin de partie visible.
      ListHeaderComponent={
        <View>
          {/* Nom de la playlist = menu (changer / importer / supprimer). */}
          <Pressable
            ref={titleRef}
            style={({ pressed }) => [styles.playlistBtn, pressed && ui.pressed]}
            onPress={() => {
              tapFeedback();
              setPanel((p) => (p === 'playlists' ? null : 'playlists'));
            }}
            onLongPress={() => showActionMenu('Playlists', playlistActions)}
            accessibilityActions={rotorActions(playlistActions)}
            onAccessibilityAction={(e) => runRotorAction(e, playlistActions)}
            android_ripple={ui.ripple}
            hitSlop={ui.hitSlop}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={`Playlist ${active?.name || ''}, ${channels.length} chaînes`}
            accessibilityHint={
              (playlists.length > 1 ? 'Toucher deux fois pour changer de playlist. ' : '') + moreActionsHint
            }
            accessibilityState={{ expanded: panel === 'playlists' }}
          >
            <Text style={styles.playlistName} accessible={false}>{active?.name}</Text>
            <Text style={styles.playlistSub} accessible={false}>
              {channels.length} chaînes{playlists.length > 1 ? ` · ${playlists.length} playlists ▾` : ''}
            </Text>
          </Pressable>

          {panel === 'playlists' ? (
            <View style={styles.menu}>
              {playlists.map((p) => (
                <Pressable
                  key={p.id}
                  style={[styles.menuItem, p.id === active?.id && styles.menuItemActive]}
                  onPress={() => doSwitch(p.id)}
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel={`${p.name}, ${p.channels.length} chaînes${p.id === active?.id ? ', active' : ''}`}
                  accessibilityState={{ selected: p.id === active?.id }}
                >
                  <Text style={styles.menuItemText} accessible={false}>
                    {p.name} ({p.channels.length})
                  </Text>
                </Pressable>
              ))}
              <Pressable style={styles.menuItem} onPress={promptImportPlaylist} accessible={true} accessibilityRole="button" accessibilityLabel="Importer une autre playlist">
                <Text style={[styles.menuItemText, { color: colors.accent }]} accessible={false}>+ Importer une autre playlist</Text>
              </Pressable>
              <Pressable style={styles.menuItem} onPress={confirmDeletePlaylist} accessible={true} accessibilityRole="button" accessibilityLabel="Supprimer cette playlist">
                <Text style={[styles.menuItemText, { color: colors.danger }]} accessible={false}>Supprimer cette playlist</Text>
              </Pressable>
            </View>
          ) : null}

          {/* Boutons principaux. */}
          <View style={styles.actions}>
            <Pressable
              ref={refFor('recordings')}
              style={styles.actionBtn}
              onPress={() => {
                markOpened('recordings');
                navigation.navigate('Recordings');
              }}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Enregistrement, voir et programmer mes enregistrements"
            >
              <Text style={styles.actionText} accessible={false}>⏺ Enregistrement</Text>
            </Pressable>
            <Pressable
              style={styles.actionBtn}
              onPress={() => setPanel((p) => (p === 'groups' ? null : 'groups'))}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={`Groupes, actuellement ${group || 'tous'}. Toucher pour choisir un groupe`}
              accessibilityState={{ expanded: panel === 'groups' }}
            >
              <Text style={styles.actionText} accessible={false}>☰ Groupe : {group || 'Tous'}</Text>
            </Pressable>
            <Pressable
              style={styles.actionBtn}
              onPress={promptImportEpg}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Importer ou changer le guide des programmes EPG"
            >
              <Text style={styles.actionText} accessible={false}>{epgSource ? 'Guide ✓' : 'Guide EPG'}</Text>
            </Pressable>
          </View>

          {panel === 'groups' ? (
            <View style={styles.menu}>
              <Pressable
                style={[styles.menuItem, !group && styles.menuItemActive]}
                onPress={() => pickGroup(null)}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel={`Tous les groupes, ${channels.length} chaînes`}
                accessibilityState={{ selected: !group }}
              >
                <Text style={styles.menuItemText} accessible={false}>Tous les groupes ({channels.length})</Text>
              </Pressable>
              {groups.map((g) => {
                const n = groupCounts[g] || 0;
                return (
                  <Pressable
                    key={g}
                    style={[styles.menuItem, group === g && styles.menuItemActive]}
                    onPress={() => pickGroup(g)}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={`${g}, ${n} chaînes`}
                    accessibilityState={{ selected: group === g }}
                  >
                    <Text style={styles.menuItemText} accessible={false}>{g} ({n})</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <TextInput
            style={styles.filter}
            value={filter}
            onChangeText={setFilter}
            placeholder="Filtrer par nom…"
            placeholderTextColor={colors.textDim}
            accessibilityLabel="Filtrer les chaînes par nom"
            autoCorrect={false}
          />
          {/* En-tête de la liste : repère pour la navigation par en-têtes de
              TalkBack (l'écran n'en avait aucun). */}
          <Text style={styles.count} accessibilityRole="header">
            {shown.length} chaîne{shown.length > 1 ? 's' : ''}{group ? ` dans ${group}` : ''}
          </Text>
        </View>
      }
      ListEmptyComponent={<Text style={styles.count}>Aucune chaîne ne correspond.</Text>}
      renderItem={({ item }) => {
        const { now, next } = programsFor(item.tvgId);
        const a11y =
          `${item.name}` +
          (now ? `. En ce moment : ${now.title || 'programme'}` : '') +
          (next ? `. Ensuite à ${hhmm(next.start)} : ${next.title || 'programme'}` : '');
        const acts = channelActions(item);
        const index = channelIndex.get(item);
        return (
          <Pressable
            ref={refFor(`chaine:${index}`)}
            style={({ pressed }) => [styles.channel, pressed && ui.pressed]}
            onPress={() => {
              markOpened(`chaine:${index}`);
              navigation.navigate('LivePlayer', { index });
            }}
            onLongPress={() => showActionMenu(item.name, acts)}
            accessibilityActions={rotorActions(acts)}
            onAccessibilityAction={(e) => runRotorAction(e, acts)}
            android_ripple={{ color: 'rgba(255,255,255,0.08)' }}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={a11y}
            accessibilityHint="Toucher deux fois pour regarder. Toucher deux fois et maintenir pour enregistrer ou plus d'actions"
          >
            <Text style={styles.channelName} numberOfLines={2} accessible={false}>{item.name}</Text>
            {now ? (
              <Text style={styles.epgNow} numberOfLines={1} accessible={false}>
                ● {now.title || 'En cours'}{now.stop ? ` (jusqu'à ${hhmm(now.stop)})` : ''}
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
    />
  );
}

const styles = StyleSheet.create({
  list: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  loadingText: { color: colors.textDim, marginTop: spacing.sm, fontSize: 15 },
  busy: { alignItems: 'center', marginTop: spacing.lg },
  empty: { flex: 1, backgroundColor: colors.bg, padding: spacing.xl, justifyContent: 'center' },
  emptyText: { color: colors.textDim, fontSize: 16, lineHeight: 23, marginBottom: spacing.xl },
  primaryBtn: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    padding: spacing.lg,
    alignItems: 'center',
    minHeight: 56,
    justifyContent: 'center',
  },
  primaryBtnText: { color: colors.onAccent, fontSize: 18, fontWeight: '700' },
  playlistBtn: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 56,
    justifyContent: 'center',
  },
  playlistName: { color: colors.text, fontSize: 20, fontWeight: '800' },
  playlistSub: { color: colors.textDim, fontSize: 14, marginTop: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  actionBtn: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 48,
    justifyContent: 'center',
  },
  actionText: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  menu: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    marginTop: spacing.sm,
    overflow: 'hidden',
  },
  menuItem: {
    padding: spacing.md,
    minHeight: 48,
    justifyContent: 'center',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  menuItemActive: { backgroundColor: colors.surfaceAlt },
  menuItemText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  filter: {
    backgroundColor: colors.surface,
    color: colors.text,
    borderRadius: 10,
    padding: spacing.md,
    fontSize: 16,
    borderWidth: 1,
    borderColor: colors.border,
    marginTop: spacing.md,
  },
  count: { color: colors.textDim, fontSize: 14, marginTop: spacing.sm, marginBottom: spacing.sm },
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
