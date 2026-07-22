import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  SectionList,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  Pressable,
  Alert,
  AccessibilityInfo,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import ErrorView from '../components/ErrorView';
import { colors, spacing } from '../theme';

// Trie les bibliothèques pour mettre « Audiodescriptions » en premier.
function orderViews(views) {
  return [...views].sort((a, b) => {
    const aAD = /audiodescription/i.test(a.Name) ? 0 : 1;
    const bAD = /audiodescription/i.test(b.Name) ? 0 : 1;
    return aAD - bAD;
  });
}

export default function HomeScreen({ navigation }) {
  const { auth } = useAuth();
  const { downloads } = useDownloads();
  const [sections, setSections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!auth) return;
    setError(null);
    // Une seule requête sert de sonde : si elle échoue, le serveur est
    // injoignable et on le dit, au lieu d'afficher un écran vide.
    let views;
    try {
      views = await api.getViews(auth.server, auth.token, auth.userId);
    } catch (e) {
      setError(e.message || 'Serveur injoignable.');
      setSections([]);
      return;
    }
    const [resume, nextUp, favorites] = await Promise.all([
      api.getResume(auth.server, auth.token, auth.userId).catch(() => []),
      api.getNextUp(auth.server, auth.token, auth.userId).catch(() => []),
      api.getFavorites(auth.server, auth.token, auth.userId).catch(() => []),
    ]);
    const secs = [];
    if (resume.length) secs.push({ title: 'Reprendre la lecture', data: resume, kind: 'resume' });
    if (nextUp.length) secs.push({ title: 'Épisode suivant', data: nextUp, kind: 'nextup' });
    if (favorites.length) secs.push({ title: 'Favoris', data: favorites, kind: 'favorites' });
    secs.push({ title: 'Bibliothèques', data: orderViews(views), kind: 'library' });
    setSections(secs);
  }, [auth]);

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

  function dropFromSection(kind, itemId) {
    setSections((prev) =>
      prev
        .map((s) => (s.kind === kind ? { ...s, data: s.data.filter((d) => d.Id !== itemId) } : s))
        .filter((s) => s.kind === 'library' || s.data.length > 0)
    );
  }

  // Retire un épisode/film de « Reprendre la lecture » (progression effacée).
  function confirmRemoveResume(item) {
    const name = item.SeriesName ? `${item.SeriesName} — ${item.Name}` : item.Name;
    Alert.alert(
      'Retirer de la liste ?',
      `« ${name} » sera retiré de « Reprendre la lecture ». La progression sera effacée, mais le titre reste dans ta bibliothèque.`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Retirer',
          style: 'destructive',
          onPress: async () => {
            dropFromSection('resume', item.Id);
            AccessibilityInfo.announceForAccessibility(`${item.Name} retiré de la liste`);
            try {
              await api.removeFromResume(auth.server, auth.token, auth.userId, item.Id);
            } catch (e) {
              AccessibilityInfo.announceForAccessibility('Le serveur a refusé, la liste est rétablie');
              load();
            }
          },
        },
      ]
    );
  }

  // « Épisode suivant » se vide en marquant l'épisode comme vu : la série
  // proposera alors l'épisode d'après.
  function confirmSkipNextUp(item) {
    const name = item.SeriesName ? `${item.SeriesName} — ${item.Name}` : item.Name;
    Alert.alert(
      'Marquer comme vu ?',
      `« ${name} » sera marqué comme vu et disparaîtra d'« Épisode suivant ». La série proposera l'épisode d'après.`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Marquer vu',
          onPress: async () => {
            dropFromSection('nextup', item.Id);
            AccessibilityInfo.announceForAccessibility(`${item.Name} marqué comme vu`);
            try {
              await api.setPlayed(auth.server, auth.token, auth.userId, item.Id, true);
            } catch (e) {
              AccessibilityInfo.announceForAccessibility('Le serveur a refusé, la liste est rétablie');
              load();
            }
          },
        },
      ]
    );
  }

  function openItem(item, kind) {
    if (kind === 'library') {
      navigation.navigate('LibraryItems', { parentId: item.Id, title: item.Name });
    } else if (item.Type === 'Episode' || item.Type === 'Movie') {
      navigation.navigate('Player', { itemId: item.Id });
    } else {
      navigation.navigate('Detail', { itemId: item.Id, title: item.Name });
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loadingText} accessibilityLiveRegion="polite">
          Chargement de l'accueil…
        </Text>
      </View>
    );
  }

  if (error) {
    const hasLocal = Object.keys(downloads || {}).length > 0;
    return <ErrorView message={error} onRetry={onRefresh} hasLocalContent={hasLocal} />;
  }

  return (
    <SectionList
      style={styles.list}
      contentContainerStyle={styles.content}
      sections={sections}
      keyExtractor={(item, index) => `${item.Id}-${index}`}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
      }
      renderSectionHeader={({ section }) => (
        <Text style={styles.sectionHeader} accessibilityRole="header">
          {section.title}
        </Text>
      )}
      renderItem={({ item, section }) => (
        <View>
          <MediaCard item={item} onPress={() => openItem(item, section.kind)} />
          {section.kind === 'resume' ? (
            <Pressable
              style={styles.secondaryAction}
              onPress={() => confirmRemoveResume(item)}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={`Retirer ${item.Name} de la liste Reprendre la lecture`}
              accessibilityHint="La progression sera effacée"
            >
              <Text style={styles.secondaryActionText} accessible={false}>
                Retirer de la liste
              </Text>
            </Pressable>
          ) : null}
          {section.kind === 'nextup' ? (
            <Pressable
              style={styles.secondaryAction}
              onPress={() => confirmSkipNextUp(item)}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={`Marquer ${item.Name} comme vu et le retirer d'Épisode suivant`}
            >
              <Text style={styles.secondaryActionText} accessible={false}>
                Marquer comme vu
              </Text>
            </Pressable>
          ) : null}
        </View>
      )}
      stickySectionHeadersEnabled={false}
    />
  );
}

const styles = StyleSheet.create({
  list: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  loadingText: { color: colors.textDim, marginTop: spacing.md, fontSize: 15 },
  sectionHeader: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  secondaryAction: {
    alignSelf: 'flex-start',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginTop: 2,
    marginBottom: spacing.sm,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    minHeight: 44,
    justifyContent: 'center',
  },
  secondaryActionText: { color: colors.textDim, fontSize: 14, fontWeight: '600' },
});
