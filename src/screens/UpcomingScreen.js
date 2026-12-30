import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import * as api from '../api/jellyfin';
import ErrorView from '../components/ErrorView';
import { useAuth } from '../context/AuthContext';
import { useScreenFocus } from '../hooks/useA11yFocus';
import { episodeLine, groupByDay } from '../utils/upcoming';
import { colors, spacing, ui } from '../theme';

/**
 * Prochains épisodes des séries du serveur, jour par jour. UN arrêt du lecteur
 * d'écran par épisode ; un appui ouvre la fiche de la série.
 */
export default function UpcomingScreen({ navigation }) {
  const { auth } = useAuth();
  const [sections, setSections] = useState(null); // null : pas encore chargé
  const [error, setError] = useState(null);
  const { titleRef, refFor, markOpened, focusTitle } = useScreenFocus();
  const loadedRef = useRef(false);

  const load = useCallback(
    async (signal) => {
      try {
        const eps = await api.getUpcoming(auth.server, auth.token, auth.userId, { signal });
        if (signal?.aborted) return;
        setSections(groupByDay(eps));
        setError(null);
        if (!loadedRef.current) {
          loadedRef.current = true;
          focusTitle();
        }
      } catch (e) {
        // Déjà affiché une fois : la liste reste, sans message.
        if (!e?.aborted && !loadedRef.current) setError(e?.message || 'Serveur injoignable.');
      }
    },
    [auth, focusTitle]
  );

  useFocusEffect(
    useCallback(() => {
      if (!auth) return undefined;
      const controller = new AbortController();
      load(controller.signal);
      return () => controller.abort();
    }, [auth, load])
  );

  if (error) {
    return (
      <ErrorView
        message={error}
        onRetry={() => {
          setError(null);
          load();
        }}
      />
    );
  }
  if (!sections) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loading} accessibilityLiveRegion="polite">
          Chargement des prochains épisodes…
        </Text>
      </View>
    );
  }

  const count = sections.reduce((n, s) => n + s.data.length, 0);
  return (
    <SectionList
      style={styles.screen}
      contentContainerStyle={styles.content}
      sections={sections}
      keyExtractor={(e) => e.Id}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        <Text ref={titleRef} style={styles.summary}>
          {count ? `${count} épisode${count > 1 ? 's' : ''} à venir` : 'Aucun épisode à venir'}
        </Text>
      }
      ListEmptyComponent={
        <Text style={styles.empty}>
          Ton serveur ne connaît aucune date de sortie. Avec Jellyfin 12, un administrateur peut
          l'activer : tableau de bord du serveur, Extensions, TMDb, option « Create unaired
          (upcoming) episodes », puis choisir la médiathèque de séries juste en dessous.
        </Text>
      }
      renderSectionHeader={({ section }) => (
        <Text style={styles.day} accessibilityRole="header">{section.title}</Text>
      )}
      renderItem={({ item }) => (
        <Pressable
          ref={refFor(item.Id)}
          style={({ pressed }) => [styles.row, pressed && ui.pressed]}
          onPress={() => {
            markOpened(item.Id);
            navigation.navigate('Detail', { itemId: item.SeriesId, title: item.SeriesName });
          }}
          android_ripple={ui.ripple}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`${item.SeriesName || 'Série'}, ${episodeLine(item)}`}
          accessibilityHint="Toucher deux fois pour ouvrir la série"
        >
          <Text style={styles.series} accessible={false}>{item.SeriesName || 'Série'}</Text>
          <Text style={styles.episode} accessible={false}>{episodeLine(item)}</Text>
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  loading: { color: colors.textDim, marginTop: spacing.md, fontSize: 15 },
  summary: { color: colors.textDim, fontSize: 16 },
  empty: { color: colors.text, fontSize: 16, lineHeight: 24, marginTop: spacing.lg },
  day: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '800',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  row: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 64,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  series: { color: colors.text, fontSize: 17, fontWeight: '700' },
  episode: { color: colors.textDim, fontSize: 14, marginTop: 2 },
});
