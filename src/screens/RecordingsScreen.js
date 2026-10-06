import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  SectionList,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  AccessibilityInfo,
  Alert,
  RefreshControl,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSettings } from '../context/SettingsContext';
import { usePrompt } from '../context/PromptContext';
import { useActionMenu } from '../context/ActionMenuContext';
import ErrorView from '../components/ErrorView';
import * as recorder from '../api/recorder';
import { tapFeedback } from '../utils/haptics';
import { colors, spacing, actionsHint, ui } from '../theme';

const STATUS_LABEL = {
  pending: 'Programmé',
  recording: 'En cours',
  done: 'Terminé',
  failed: 'Échec',
  canceled: 'Annulé',
  interrupted: 'Interrompu',
};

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

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await recorder.listRecordings(settings);
      const list = (r?.jobs || []).sort((a, b) => (b.start || 0) - (a.start || 0));
      setJobs(list);
    } catch (e) {
      setError(e.message || 'Service injoignable.');
    }
  }, [settings]);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      load().finally(() => setLoading(false));
    }, [load])
  );

  async function onRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  function goSchedule() {
    AccessibilityInfo.announceForAccessibility(
      `Choisis une chaîne, puis « Programmer un enregistrement » ${actionsHint}`
    );
    navigation.navigate('LiveTVMain');
  }

  function playRecording(job) {
    const u = recorder.recordingFileUrl(settings, job.id);
    if (!u) return Alert.alert('Service non configuré', 'Renseigne l’adresse et le jeton dans Réglages → Enregistrement TV.');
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
              AccessibilityInfo.announceForAccessibility(`${job.name} ${isPending ? 'supprimé' : 'arrêté'}`);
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
            AccessibilityInfo.announceForAccessibility(`${job.name} supprimé`);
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
        AccessibilityInfo.announceForAccessibility(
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
    return <ErrorView message={error} onRetry={onRefresh} />;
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
          accessibilityHint={`Ouvre la liste des chaînes ; choisis-en une puis Programmer ${actionsHint}`}
        >
          <Text style={styles.scheduleText} accessible={false}>＋ Programmer un enregistrement</Text>
        </Pressable>
      }
      renderSectionHeader={({ section }) =>
        section.data.length ? (
          <Text style={styles.sectionHeader} accessibilityRole="header">{section.title}</Text>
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
            ? `Toucher deux fois pour lire. Autres actions ${actionsHint}.`
            : `Actions ${actionsHint}.`;
        return (
          <Pressable
            style={({ pressed }) => [styles.card, pressed && ui.pressed]}
            onPress={onPress}
            onLongPress={() => showActionMenu(item.name, acts)}
            android_ripple={{ color: 'rgba(255,255,255,0.08)' }}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={`${item.name}. ${st}. ${when(item.start)}${repeat}, ${Math.round((item.duration || 0) / 60)} minutes`}
            accessibilityHint={hint}
            accessibilityActions={acts.map((a) => ({ name: a.name, label: a.name }))}
            onAccessibilityAction={(e) => {
              const f = acts.find((a) => a.name === e.nativeEvent.actionName);
              if (f) f.onPress();
            }}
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
