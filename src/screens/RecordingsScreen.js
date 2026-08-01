import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  AccessibilityInfo,
  Alert,
  RefreshControl,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSettings } from '../context/SettingsContext';
import ErrorView from '../components/ErrorView';
import * as recorder from '../api/recorder';
import { colors, spacing } from '../theme';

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

  // « Programmer un enregistrement » : la programmation se fait depuis une chaîne
  // (rotor). On renvoie donc vers la liste des chaînes avec la marche à suivre.
  function goSchedule() {
    AccessibilityInfo.announceForAccessibility(
      'Choisis une chaîne, puis « Programmer un enregistrement » dans le rotor'
    );
    navigation.navigate('LiveTVMain');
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
              AccessibilityInfo.announceForAccessibility(`${job.name} supprimé`);
              load();
            } catch (e) {
              Alert.alert('Erreur', e.message || 'Suppression impossible.');
            }
          },
        },
      ]
    );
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

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={jobs}
      keyExtractor={(j) => j.id}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      ListHeaderComponent={
        <Pressable
          style={styles.scheduleBtn}
          onPress={goSchedule}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Programmer un enregistrement"
          accessibilityHint="Ouvre la liste des chaînes ; choisis-en une puis Programmer dans le rotor"
        >
          <Text style={styles.scheduleText} accessible={false}>＋ Programmer un enregistrement</Text>
        </Pressable>
      }
      ListEmptyComponent={<Text style={styles.dim}>Aucun enregistrement pour l’instant.</Text>}
      renderItem={({ item }) => {
        const st = STATUS_LABEL[item.status] || item.status;
        const cancelable = item.status === 'pending' || item.status === 'recording';
        const repeat = item.repeat === 'daily' ? ', tous les jours' : item.repeat === 'weekly' ? ', chaque semaine' : '';
        return (
          <View style={styles.card}>
            <Text style={styles.name} numberOfLines={2}>{item.name}</Text>
            <Text
              style={styles.meta}
              accessibilityLabel={`${item.name}. ${st}. ${when(item.start)}${repeat}`}
            >
              {st} · {when(item.start)} · {Math.round((item.duration || 0) / 60)} min{repeat}
            </Text>
            {cancelable ? (
              <Pressable
                style={styles.cancel}
                onPress={() => confirmCancel(item)}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel={
                  item.status === 'pending'
                    ? `Supprimer la programmation de ${item.name}`
                    : `Arrêter l'enregistrement de ${item.name}`
                }
              >
                <Text style={styles.cancelText} accessible={false}>
                  {item.status === 'pending' ? 'Supprimer la programmation' : 'Arrêter'}
                </Text>
              </Pressable>
            ) : null}
          </View>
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
    marginBottom: spacing.lg,
  },
  scheduleText: { color: colors.onAccent, fontSize: 17, fontWeight: '700' },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  name: { color: colors.text, fontSize: 17, fontWeight: '600' },
  meta: { color: colors.textDim, fontSize: 14, marginTop: 3 },
  cancel: { marginTop: spacing.sm, paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center' },
  cancelText: { color: colors.danger, fontSize: 15, fontWeight: '600' },
});
