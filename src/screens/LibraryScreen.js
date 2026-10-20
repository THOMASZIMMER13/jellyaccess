import React, { useCallback, useRef, useState } from 'react';
import { View, Text, FlatList, StyleSheet, ActivityIndicator } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import ErrorView from '../components/ErrorView';
import { useScreenFocus } from '../hooks/useA11yFocus';
import { colors, spacing } from '../theme';

export default function LibraryScreen({ navigation }) {
  const { auth } = useAuth();
  const [views, setViews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const { titleRef, refFor, markOpened, focusTitle } = useScreenFocus();
  const loadedRef = useRef(false);

  // `silent` : retour sur l'écran — la liste reste montée (défilement et focus
  // TalkBack conservés) et un échec laisse les bibliothèques déjà affichées.
  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const v = await api.getViews(auth.server, auth.token, auth.userId);
        setViews(api.orderViews(v));
        setError(null);
      } catch (e) {
        if (!silent) setError(e.message || 'Serveur injoignable.');
      } finally {
        if (!silent) {
          loadedRef.current = true;
          setLoading(false);
          focusTitle();
        }
      }
    },
    [auth, focusTitle]
  );

  useFocusEffect(
    useCallback(() => {
      load({ silent: loadedRef.current });
    }, [load])
  );

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loadingText} accessibilityLiveRegion="polite">
          Chargement des bibliothèques…
        </Text>
      </View>
    );
  }

  if (error) {
    return <ErrorView message={error} onRetry={() => load()} />;
  }

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={views}
      keyExtractor={(item) => item.Id}
      ListHeaderComponent={
        <Text ref={titleRef} style={styles.header} accessibilityRole="header">
          {`Bibliothèques, ${views.length}`}
        </Text>
      }
      renderItem={({ item }) => (
        <MediaCard
          ref={refFor(item.Id)}
          item={item}
          onPress={() => {
            markOpened(item.Id);
            navigation.navigate('LibraryItems', { parentId: item.Id, title: item.Name });
          }}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  list: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  header: { color: colors.text, fontSize: 28, fontWeight: '800', marginBottom: spacing.md },
  loadingText: { color: colors.textDim, marginTop: spacing.md, fontSize: 15 },
});
