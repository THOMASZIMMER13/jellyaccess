import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  SectionList,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  Alert,
  RefreshControl,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSettings } from '../context/SettingsContext';
import { usePrompt } from '../context/PromptContext';
import { useActionMenu } from '../context/ActionMenuContext';
import { rotorActions, runRotorAction } from '../utils/rotorActions';
import ErrorView from '../components/ErrorView';
import { useScreenFocus } from '../hooks/useA11yFocus';
import * as recorder from '../api/recorder';
import { tapFeedback } from '../utils/haptics';
import { colors, spacing, moreActionsHint, ui } from '../theme';
import { announce } from '../utils/announce';

const STATUS_LABEL = {
  pending: 'Programmé',
  recording: 'En cours',
  done: 'Terminé',
  failed: 'Échec',
  canceled: 'Annulé',
  interrupted: 'Interrompu',
};

const POLL_MS = 30000;

// Annonce les changements d'état entre deux lectures de la liste (une phrase
// par enregistrement concerné, regroupées en une seule annonce).
function announceChanges(before, after) {
  const prev = new Map(before.map((j) => [j.id, j.status]));
  const msgs = [];
  for (const j of after) {
    const was = prev.get(j.id);
    if (!was || was === j.status) continue;
    const name = j.name || 'Enregistrement';
    if (j.status === 'done') msgs.push(`${name} : enregistrement terminé`);
    else if (j.status === 'failed') msgs.push(`${name} : échec de l'enregistrement`);
    else if (j.status === 'interrupted') msgs.push(`${name} : enregistrement interrompu`);
    else if (j.status === 'recording' && was === 'pending') msgs.push(`${name} : enregistrement démarré`);
  }
  if (msgs.length) announce(msgs.join('. '));
}

function when(epoch) {
  const d = new Date(epoch * 1000);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} à ${String(
    d.getHours()
  ).padStart(2, '0')}h${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function RecordingsScreen({ navigation }) {
  const { settings } = useSettings();
  const prompt = usePrompt();
  const showActionMenu = useActionMenu();
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  // Focus TalkBack : en-tête de la première section à l'ouverture,
  // enregistrement lu au retour du lecteur.
  const { titleRef, refFor, markOpened, focusTitle } = useScreenFocus();
  const loadedRef = useRef(false);

  // Dernière liste connue : sert à annoncer ce qui a changé depuis (fin, échec,
  // démarrage d'un enregistrement programmé) lors d'un rafraîchissement.
  const jobsRef = useRef(null);

  // `silent` : retour sur l'écran ou rafraîchissement périodique — la liste
  // reste montée, un échec garde les enregistrements déjà affichés, et les
  // changements d'état sont annoncés. Après une action de l'utilisateur
  // (arrêt, suppression…), l'action est déjà annoncée : rien de plus.
  const load = useCallback(
    async ({ silent = false } = {}) => {
      try {
        const r = await recorder.listRecordings(settings);
        const list = (r?.jobs || []).sort((a, b) => (b.start || 0) - (a.start || 0));
        const before = jobsRef.current;
        jobsRef.current = list;
        setJobs(list);
        setError(null);
        if (before && silent) announceChanges(before, list);
        return true;
      } catch (e) {
        if (!silent) setError(e.message || 'Service injoignable.');
        return false;
      }
    },
    [settings]
  );

  // Rafraîchissement silencieux toutes les 30 s, seulement quand l'écran est
  // affiché ET qu'un enregistrement est en cours ou programmé : la fin d'un
  // enregistrement se voit (et s'entend) sans quitter l'écran.
  const hasLiveJobs = jobs.some((j) => j.status === 'recording' || j.status === 'pending');
  useFocusEffect(
    useCallback(() => {
      if (!hasLiveJobs) return undefined;
      const t = setInterval(() => load({ silent: true }), POLL_MS);
      return () => clearInterval(t);
    }, [hasLiveJobs, load])
  );

  // Spinner au premier affichage seulement, ensuite rafraîchissement silencieux.
  useFocusEffect(
    useCallback(() => {
      if (loadedRef.current) {
        load({ silent: true });
        return;
      }
      setLoading(true);
      load().finally(() => {
        loadedRef.current = true;
        setLoading(false);
        focusTitle();
      });
    }, [load, focusTitle])
  );

  // « Tirer pour actualiser » : la liste reste affichée, le résultat est
  // annoncé.
  async function onRefresh() {
    setRefreshing(true);
    const ok = await load({ silent: true });
    setRefreshing(false);
    announce(ok ? 'Enregistrements actualisés' : 'Actualisation impossible');
  }

  // « Réessayer » depuis l'écran d'erreur : chargement complet.
  async function onRetry() {
    setLoading(true);
    await load();
    setLoading(false);
    focusTitle();
  }

  function goSchedule() {
    announce(
      'Choisis une chaîne, touche-la deux fois et maintiens, puis « Programmer un enregistrement »'
    );
    navigation.navigate('LiveTVMain');
  }

  function playRecording(job) {
    const u = recorder.recordingFileUrl(settings, job.id);
    if (!u) return Alert.alert('Service non configuré', recorder.RECORDER_NOT_CONFIGURED_MESSAGE);
    markOpened(job.id);
    navigation.navigate('RecordingPlayer', { url: u, name: job.name });
  }

  function confirmCancel(job) {
    const isPending = job.status === 'pending';
    Alert.alert(
      isPending ? 'Supprimer la programmation' : 'Arrêter l’enregistrement',
      `${isPending ? 'Supprimer la programmation de' : 'Arrêter'} « ${job.name} » ?`,
      [
        { text: 'Non', style: 'cancel' },
        {
          text: 'Oui',
          style: 'destructive',
          onPress: async () => {
            try {
              await recorder.cancelRecording(settings, job.id);
              announce(`${job.name} ${isPending ? 'supprimé' : 'arrêté'}`);
              load();
            } catch (e) {
              Alert.alert('Erreur', e.message || 'Opération impossible.');
            }
          },
        },
      ]
    );
  }

  function confirmDelete(job) {
    Alert.alert('Supprimer l’enregistrement', `Supprimer définitivement « ${job.name} » ?`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: async () => {
          try {
            await recorder.deleteRecording(settings, job.id);
            announce(`${job.name} supprimé`);
            load();
          } catch (e) {
            Alert.alert('Erreur', e.message || 'Suppression impossible.');
          }
        },
      },
    ]);
  }

  function doExtend(job, deltaSec) {
    recorder
      .extendRecording(settings, job.id, deltaSec)
      .then((r) => {
        announce(
          `Durée mise à jour : ${Math.round((r?.duration || 0) / 60)} minutes`
        );
        load();
      })
      .catch((e) => Alert.alert('Erreur', e.message || 'Modification impossible.'));
  }

  async function promptExtend(job, sign) {
    const val = await prompt({
      title: sign > 0 ? 'Prolonger de' : 'Réduire de',
      message: 'Nombre de minutes',
      keyboardType: 'number-pad',
    });
    if (val == null) return;
    const m = parseInt(String(val).replace(/[^0-9]/g, ''), 10);
    if (!m || m < 1) return;
    doExtend(job, sign * m * 60);
  }

  function extendMenu(job, sign) {
    const title = sign > 0 ? 'Prolonger la durée' : 'Réduire la durée';
    const steps = sign > 0 ? [15, 30, 60] : [15, 30];
    Alert.alert(title, 'De combien ?', [
      ...steps.map((m) => ({
        text: `${sign > 0 ? '+' : '−'}${m} min`,
        onPress: () => doExtend(job, sign * m * 60),
      })),
      { text: 'Personnalisé…', onPress: () => promptExtend(job, sign) },
      { text: 'Annuler', style: 'cancel' },
    ]);
  }

  // Actions TalkBack selon le statut.
  function actionsFor(item) {
    if (item.status === 'done') {
      return [
        { name: 'Lire', onPress: () => playRecording(item) },
        { name: 'Supprimer', onPress: () => confirmDelete(item) },
      ];
    }
    if (item.status === 'recording') {
      return [
        { name: 'Annuler l’enregistrement', onPress: () => confirmCancel(item) },
        { name: 'Prolonger la durée', onPress: () => extendMenu(item, 1) },
        { name: 'Réduire la durée', onPress: () => extendMenu(item, -1) },
      ];
    }
    if (item.status === 'pending') {
      return [
        { name: 'Supprimer la programmation', onPress: () => confirmCancel(item) },
        { name: 'Prolonger la durée', onPress: () => extendMenu(item, 1) },
        { name: 'Réduire la durée', onPress: () => extendMenu(item, -1) },
      ];
    }
    return [{ name: 'Supprimer', onPress: () => confirmDelete(item) }];
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.dim} accessibilityLiveRegion="polite">Chargement des enregistrements…</Text>
      </View>
    );
  }

  if (error) {
    return (
      <ErrorView
        title="Service d'enregistrement injoignable"
        message={error}
        onRetry={onRetry}
      />
    );
  }

  // Deux sections : en cours & programmés d'abord, puis le reste.
  const activeJobs = jobs.filter((j) => j.status === 'recording' || j.status === 'pending');
  const restJobs = jobs.filter((j) => j.status !== 'recording' && j.status !== 'pending');
  const sections = [];
  if (activeJobs.length) sections.push({ title: 'En cours et programmés', data: activeJobs });
  sections.push({ title: 'Enregistrements', data: restJobs });

  return (
    <SectionList
      style={styles.screen}
      contentContainerStyle={styles.content}
      sections={sections}
      keyExtractor={(j) => j.id}
      stickySectionHeadersEnabled={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      ListHeaderComponent={
        <Pressable
          style={({ pressed }) => [styles.scheduleBtn, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            goSchedule();
          }}
          android_ripple={ui.rippleDark}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Programmer un enregistrement"
          accessibilityHint="Ouvre la liste des chaînes ; choisis-en une, touche-la deux fois et maintiens, puis Programmer"
        >
          <Text style={styles.scheduleText} accessible={false}>＋ Programmer un enregistrement</Text>
        </Pressable>
      }
      renderSectionHeader={({ section }) =>
        section.data.length ? (
          <Text
            ref={section === sections[0] ? titleRef : undefined}
            style={styles.sectionHeader}
            accessibilityRole="header"
          >
            {section.title}
          </Text>
        ) : (
          <Text style={styles.dim}>Aucun enregistrement pour l’instant.</Text>
        )
      }
      renderItem={({ item }) => {
        const st = STATUS_LABEL[item.status] || item.status;
        const repeat = item.repeat === 'daily' ? ', tous les jours' : item.repeat === 'weekly' ? ', chaque semaine' : '';
        const acts = actionsFor(item);
        const onPress = item.status === 'done' ? () => playRecording(item) : undefined;
        const hint =
          item.status === 'done'
            ? `Toucher deux fois pour lire. ${moreActionsHint}`
            : 'Toucher deux fois et maintenir pour les actions';
        return (
          <Pressable
            ref={refFor(item.id)}
            style={({ pressed }) => [styles.card, pressed && ui.pressed]}
            onPress={onPress}
            onLongPress={() => showActionMenu(item.name, acts)}
            accessibilityActions={rotorActions(acts)}
            onAccessibilityAction={(e) => runRotorAction(e, acts)}
            android_ripple={{ color: 'rgba(255,255,255,0.08)' }}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={`${item.name}. ${st}. ${when(item.start)}${repeat}, ${Math.round((item.duration || 0) / 60)} minutes`}
            accessibilityHint={hint}
          >
            <Text style={styles.name} numberOfLines={2} accessible={false}>{item.name}</Text>
            <Text style={styles.meta} accessible={false}>
              {st} · {when(item.start)} · {Math.round((item.duration || 0) / 60)} min{repeat}
            </Text>
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  dim: { color: colors.textDim, fontSize: 16, marginTop: spacing.md, textAlign: 'center' },
  scheduleBtn: {
    backgroundColor: colors.accent,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    minHeight: 52,
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  scheduleText: { color: colors.onAccent, fontSize: 17, fontWeight: '700' },
  sectionHeader: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: '800',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 56,
    justifyContent: 'center',
  },
  name: { color: colors.text, fontSize: 17, fontWeight: '600' },
  meta: { color: colors.textDim, fontSize: 14, marginTop: 3 },
});
