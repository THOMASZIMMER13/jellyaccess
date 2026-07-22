import React, { useCallback, useLayoutEffect, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  TextInput,
  Pressable,
  AccessibilityInfo,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import ErrorView from '../components/ErrorView';
import { colors, spacing } from '../theme';

export default function LibraryItemsScreen({ route, navigation }) {
  const { auth } = useAuth();
  const { parentId, title } = route.params;
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [adOnly, setAdOnly] = useState(false);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useLayoutEffect(() => {
    navigation.setOptions({ title: title || 'Bibliothèque' });
  }, [navigation, title]);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      setLoading(true);
      setError(null);
      api
        .getItems(auth.server, auth.token, auth.userId, {
          ParentId: parentId,
          SortBy: 'SortName',
          SortOrder: 'Ascending',
          // MediaStreams permet de repérer les titres ayant une piste audiodescription.
          Fields: 'PrimaryImageAspectRatio,MediaStreams',
        })
        .then((r) => alive && setItems(r))
        .catch((e) => alive && setError(e.message || 'Serveur injoignable.'))
        .finally(() => alive && setLoading(false));
      return () => {
        alive = false;
      };
    }, [auth, parentId, reloadKey])
  );

  function openItem(item) {
    if (item.Type === 'Movie') {
      navigation.navigate('Player', { itemId: item.Id });
    } else {
      navigation.navigate('Detail', { itemId: item.Id, title: item.Name });
    }
  }

  // Un titre est « avec audiodescription » si l'une de ses pistes audio le mentionne.
  // Les séries n'exposent pas leurs pistes ici : on ne les masque jamais à tort.
  function hasAudioDescription(i) {
    if (i.Type === 'Series') return true;
    return api.findAudioDescriptionIndex(i) != null;
  }

  let filtered = filter
    ? items.filter((i) => i.Name?.toLowerCase().includes(filter.toLowerCase()))
    : items;
  if (adOnly) filtered = filtered.filter(hasAudioDescription);

  function toggleAdOnly() {
    const next = !adOnly;
    setAdOnly(next);
    AccessibilityInfo.announceForAccessibility(
      next ? 'Filtre audiodescription activé' : 'Filtre audiodescription désactivé'
    );
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loadingText} accessibilityLiveRegion="polite">
          Chargement…
        </Text>
      </View>
    );
  }

  if (error) {
    return <ErrorView message={error} onRetry={() => setReloadKey((k) => k + 1)} />;
  }

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={filtered}
      keyExtractor={(item) => item.Id}
      ListHeaderComponent={
        <View>
          <TextInput
            style={styles.filter}
            value={filter}
            onChangeText={setFilter}
            placeholder="Filtrer par nom…"
            placeholderTextColor={colors.textDim}
            accessibilityLabel="Filtrer la liste par nom"
            autoCorrect={false}
          />
          <Pressable
            style={[styles.adBtn, adOnly && styles.adBtnActive]}
            onPress={toggleAdOnly}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Afficher uniquement les titres avec audiodescription"
            accessibilityState={{ selected: adOnly }}
          >
            <Text style={[styles.adBtnText, adOnly && styles.adBtnTextActive]} accessible={false}>
              {adOnly ? 'Audiodescription seulement : activé' : 'Audiodescription seulement'}
            </Text>
          </Pressable>
          <Text style={styles.count} accessibilityLiveRegion="polite">
            {filtered.length} élément{filtered.length > 1 ? 's' : ''}
          </Text>
        </View>
      }
      ListEmptyComponent={<Text style={styles.empty}>Aucun élément.</Text>}
      renderItem={({ item }) => <MediaCard item={item} onPress={() => openItem(item)} />}
    />
  );
}

const styles = StyleSheet.create({
  list: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  filter: {
    backgroundColor: colors.surface,
    color: colors.text,
    borderRadius: 10,
    padding: spacing.md,
    fontSize: 16,
    marginBottom: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  empty: { color: colors.textDim, textAlign: 'center', marginTop: spacing.xl, fontSize: 16 },
  adBtn: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
  },
  adBtnActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  adBtnText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  adBtnTextActive: { color: colors.bg },
  count: { color: colors.textDim, fontSize: 14, marginTop: spacing.sm, marginBottom: spacing.sm },
  loadingText: { color: colors.textDim, marginTop: spacing.md, fontSize: 15 },
});
