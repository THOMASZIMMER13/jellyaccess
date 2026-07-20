import React, { useCallback, useState } from 'react';
import { View, Text, SectionList, StyleSheet, RefreshControl, ActivityIndicator } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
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
  const [sections, setSections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!auth) return;
    const [resume, nextUp, views] = await Promise.all([
      api.getResume(auth.server, auth.token, auth.userId).catch(() => []),
      api.getNextUp(auth.server, auth.token, auth.userId).catch(() => []),
      api.getViews(auth.server, auth.token, auth.userId).catch(() => []),
    ]);
    const secs = [];
    if (resume.length) secs.push({ title: 'Reprendre la lecture', data: resume });
    if (nextUp.length) secs.push({ title: 'Épisode suivant', data: nextUp });
    secs.push({ title: 'Bibliothèques', data: orderViews(views), isLibrary: true });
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

  function openItem(item, isLibrary) {
    if (isLibrary) {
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
        <Text style={styles.loadingText}>Chargement de l'accueil…</Text>
      </View>
    );
  }

  return (
    <SectionList
      style={styles.list}
      contentContainerStyle={styles.content}
      sections={sections}
      keyExtractor={(item) => item.Id}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      renderSectionHeader={({ section }) => (
        <Text style={styles.sectionHeader} accessibilityRole="header">
          {section.title}
        </Text>
      )}
      renderItem={({ item, section }) => (
        <MediaCard item={item} onPress={() => openItem(item, section.isLibrary)} />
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
});
