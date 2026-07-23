import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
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
import { useItemActions } from '../hooks/useItemActions';
import { colors, spacing } from '../theme';

const PAGE_SIZE = 60;

// Tris proposés. `filters` s'ajoute aux paramètres de la requête Jellyfin.
const SORTS = [
  { key: 'name', label: 'Nom', a11y: 'Trier par nom', SortBy: 'SortName', SortOrder: 'Ascending' },
  {
    key: 'recent',
    label: 'Récents',
    a11y: "Trier par date d'ajout, les plus récents d'abord",
    SortBy: 'DateCreated',
    SortOrder: 'Descending',
  },
  {
    key: 'unplayed',
    label: 'Non vus',
    a11y: 'Afficher uniquement les titres non vus',
    SortBy: 'SortName',
    SortOrder: 'Ascending',
    Filters: 'IsUnplayed',
  },
  {
    key: 'rating',
    label: 'Mieux notés',
    a11y: 'Trier par note, les mieux notés d’abord',
    SortBy: 'CommunityRating',
    SortOrder: 'Descending',
  },
];

export default function LibraryItemsScreen({ route, navigation }) {
  const { auth } = useAuth();
  const { parentId, title } = route.params;
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filter, setFilter] = useState('');
  const [adOnly, setAdOnly] = useState(false);
  const [adIds, setAdIds] = useState(null); // identifiants ayant une piste AD
  const [adScanning, setAdScanning] = useState(false);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [sortKey, setSortKey] = useState('name');
  const loadingRef = useRef(false);
  const sort = SORTS.find((s) => s.key === sortKey) || SORTS[0];
  // Après un favori ou un téléchargement, on recharge pour que les statuts
  // annoncés par VoiceOver restent justes.
  const { actionsFor, hintFor } = useItemActions(() => setReloadKey((k) => k + 1));

  useLayoutEffect(() => {
    // Le nom du dossier parcouru sert d'en-tête, quel qu'il soit.
    navigation.setOptions({ title: title || 'Bibliothèque' });
  }, [navigation, title]);

  // Chargement rapide : on ne demande QUE le strict nécessaire. Réclamer les
  // pistes audio ici obligerait le serveur à analyser chaque fichier, ce qui
  // faisait dépasser le délai sur les grandes bibliothèques.
  const fetchPage = useCallback(
    async (startIndex) => {
      const params = {
        ParentId: parentId,
        SortBy: sort.SortBy,
        SortOrder: sort.SortOrder,
        Fields: 'PrimaryImageAspectRatio',
        StartIndex: startIndex,
        Limit: PAGE_SIZE,
      };
      if (sort.Filters) params.Filters = sort.Filters;
      return api.getItemsPage(auth.server, auth.token, auth.userId, params);
    },
    [auth, parentId, sort]
  );

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      setLoading(true);
      setError(null);
      setAdOnly(false);
      setAdIds(null);
      fetchPage(0)
        .then((r) => {
          if (!alive) return;
          setItems(r.items);
          setTotal(r.total);
        })
        .catch((e) => alive && setError(e.message || 'Serveur injoignable.'))
        .finally(() => alive && setLoading(false));
      return () => {
        alive = false;
      };
    }, [fetchPage, reloadKey])
  );

  async function loadMore() {
    if (loadingRef.current || loadingMore || items.length >= total) return;
    loadingRef.current = true;
    setLoadingMore(true);
    try {
      const r = await fetchPage(items.length);
      setItems((prev) => [...prev, ...r.items]);
      setTotal(r.total);
    } catch (e) {
      AccessibilityInfo.announceForAccessibility('Chargement de la suite impossible');
    } finally {
      loadingRef.current = false;
      setLoadingMore(false);
    }
  }

  // L'analyse des pistes audio est lancée seulement si tu demandes le filtre,
  // avec un délai plus large car le serveur doit ouvrir chaque fichier.
  async function toggleAdOnly() {
    if (adOnly) {
      setAdOnly(false);
      AccessibilityInfo.announceForAccessibility('Filtre audiodescription désactivé');
      return;
    }
    if (adIds) {
      setAdOnly(true);
      AccessibilityInfo.announceForAccessibility('Filtre audiodescription activé');
      return;
    }
    setAdScanning(true);
    AccessibilityInfo.announceForAccessibility(
      'Analyse des pistes audio en cours, cela peut prendre un moment'
    );
    try {
      const scanned = await api.getItems(
        auth.server,
        auth.token,
        auth.userId,
        {
          ParentId: parentId,
          SortBy: 'SortName',
          SortOrder: 'Ascending',
          Fields: 'MediaStreams',
          Limit: 500,
        },
        { timeoutMs: 120000 }
      );
      const ids = new Set(
        scanned.filter((i) => api.findAudioDescriptionIndex(i) != null).map((i) => i.Id)
      );
      setAdIds(ids);
      setAdOnly(true);
      AccessibilityInfo.announceForAccessibility(
        `${ids.size} titre${ids.size > 1 ? 's' : ''} avec audiodescription`
      );
    } catch (e) {
      AccessibilityInfo.announceForAccessibility(
        'Analyse impossible : ' + (e.message || 'le serveur met trop de temps')
      );
    } finally {
      setAdScanning(false);
    }
  }

  function openItem(item) {
    if (item.Type === 'Movie' || item.Type === 'Episode') {
      navigation.navigate('Player', { itemId: item.Id });
    } else if (item.Type === 'Series') {
      navigation.navigate('Detail', { itemId: item.Id, title: item.Name });
    } else if (item.IsFolder) {
      // Dossier, collection, saison… : on continue à parcourir, et son nom
      // devient l'en-tête de l'écran suivant.
      navigation.navigate('LibraryItems', { parentId: item.Id, title: item.Name });
    } else {
      navigation.navigate('Detail', { itemId: item.Id, title: item.Name });
    }
  }

  let filtered = filter
    ? items.filter((i) => i.Name?.toLowerCase().includes(filter.toLowerCase()))
    : items;
  // Les séries ne sont jamais masquées : leurs pistes ne sont pas exposées ici.
  if (adOnly && adIds) {
    filtered = filtered.filter((i) => i.Type === 'Series' || adIds.has(i.Id));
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
      onEndReached={loadMore}
      onEndReachedThreshold={0.6}
      initialNumToRender={12}
      windowSize={7}
      removeClippedSubviews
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
          <Text style={styles.sortLabel} accessibilityRole="header">
            Trier
          </Text>
          <View style={styles.sortRow}>
            {SORTS.map((s) => (
              <Pressable
                key={s.key}
                style={[styles.sortChip, sortKey === s.key && styles.sortChipActive]}
                onPress={() => {
                  setSortKey(s.key);
                  AccessibilityInfo.announceForAccessibility(s.a11y);
                }}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel={s.a11y}
                accessibilityState={{ selected: sortKey === s.key }}
              >
                <Text
                  style={[styles.sortChipText, sortKey === s.key && styles.sortChipTextActive]}
                  accessible={false}
                >
                  {s.label}
                </Text>
              </Pressable>
            ))}
          </View>
          <Pressable
            style={[styles.adBtn, adOnly && styles.adBtnActive]}
            onPress={toggleAdOnly}
            disabled={adScanning}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Afficher uniquement les titres avec audiodescription"
            accessibilityHint="La première utilisation analyse les pistes audio, cela peut prendre un moment"
            accessibilityState={{ selected: adOnly, disabled: adScanning }}
          >
            <Text style={[styles.adBtnText, adOnly && styles.adBtnTextActive]} accessible={false}>
              {adScanning
                ? 'Analyse en cours…'
                : adOnly
                  ? 'Audiodescription seulement : activé'
                  : 'Audiodescription seulement'}
            </Text>
          </Pressable>
          <Text style={styles.count} accessibilityLiveRegion="polite">
            {filtered.length} élément{filtered.length > 1 ? 's' : ''}
            {total > items.length ? ` sur ${total}` : ''}
          </Text>
        </View>
      }
      ListEmptyComponent={<Text style={styles.empty}>Aucun élément.</Text>}
      ListFooterComponent={
        loadingMore ? (
          <View style={styles.footer}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.loadingText}>Chargement de la suite…</Text>
          </View>
        ) : null
      }
      renderItem={({ item }) => (
        <MediaCard
          item={item}
          onPress={() => openItem(item)}
          hint={hintFor(item)}
          actions={actionsFor(item)}
        />
      )}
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
  footer: { paddingVertical: spacing.lg, alignItems: 'center' },
  sortLabel: { color: colors.textDim, fontSize: 13, fontWeight: '700', marginBottom: spacing.xs },
  sortRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  sortChip: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 40,
    justifyContent: 'center',
  },
  sortChipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  sortChipText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  sortChipTextActive: { color: colors.onAccent },
});
