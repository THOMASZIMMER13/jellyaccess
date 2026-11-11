import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  TextInput,
  Pressable,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import { useActionMenu } from '../context/ActionMenuContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import ErrorView from '../components/ErrorView';
import StaleBanner from '../components/StaleBanner';
import { reconcileFromServer } from '../utils/statusStore';
import { shouldRefresh } from '../utils/freshness';
import { useItemActions } from '../hooks/useItemActions';
import { useScreenFocus } from '../hooks/useA11yFocus';
import { useBackOnline } from '../hooks/useBackOnline';
import { selectionFeedback } from '../utils/haptics';
import { colors, spacing, ui } from '../theme';
import { announce } from '../utils/announce';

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
  const [error, setError] = useState(null);
  // Dernière erreur : serveur injoignable (hors ligne), pas une autre panne.
  const [offlineError, setOfflineError] = useState(false);
  const { downloads } = useDownloads();
  const [sortKey, setSortKey] = useState('name');
  // Filtre par genre : genres de CE dossier, lus sur le serveur ; null = tous.
  const [genres, setGenres] = useState([]);
  const [genre, setGenre] = useState(null); // { Id, Name }
  const showActionMenu = useActionMenu();
  const loadingRef = useRef(false);
  const sort = SORTS.find((s) => s.key === sortKey) || SORTS[0];
  const { titleRef, refFor, markOpened, focusTitle } = useScreenFocus();
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const requestRef = useRef(0); // ignore les réponses d'une requête dépassée
  const loadedForRef = useRef(null); // dossier + tri déjà affichés
  // Dernière actualisation silencieuse en échec (« Hors ligne : contenu non
  // actualisé ») et heure du dernier chargement réussi (fenêtre de fraîcheur).
  const [stale, setStale] = useState(false);
  const staleRef = useRef(false);
  staleRef.current = stale;
  const lastOkRef = useRef(0);

  useLayoutEffect(() => {
    // Le nom du dossier parcouru sert d'en-tête, quel qu'il soit.
    navigation.setOptions({ title: title || 'Bibliothèque' });
  }, [navigation, title]);

  // Chargement rapide : on ne demande QUE le strict nécessaire. Réclamer les
  // pistes audio ici obligerait le serveur à analyser chaque fichier, ce qui
  // faisait dépasser le délai sur les grandes bibliothèques.
  const fetchPage = useCallback(
    async (startIndex, limit = PAGE_SIZE) => {
      const params = {
        ParentId: parentId,
        SortBy: sort.SortBy,
        SortOrder: sort.SortOrder,
        Fields: 'PrimaryImageAspectRatio',
        StartIndex: startIndex,
        Limit: limit,
      };
      if (sort.Filters) params.Filters = sort.Filters;
      if (genre) params.GenreIds = genre.Id;
      return api.getItemsPage(auth.server, auth.token, auth.userId, params);
    },
    [auth, parentId, sort, genre]
  );

  const loadKey = `${parentId}|${sort.key}|${genre?.Id || ''}`;

  // Genres du dossier (le bouton « Genre » n'apparaît que s'il y en a).
  useEffect(() => {
    let alive = true;
    api
      .getGenres(auth.server, auth.token, auth.userId, parentId)
      .then((g) => {
        if (alive) setGenres(g);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [auth, parentId]);

  function applyGenre(g) {
    setGenre(g ? { Id: g.Id, Name: g.Name } : null);
    announce(g ? `Genre ${g.Name}` : 'Tous les genres');
  }

  // Choix du genre dans le menu d'actions (liste défilante, lue par TalkBack).
  function chooseGenre() {
    selectionFeedback();
    showActionMenu('Choisir un genre', () => [
      { name: genre ? 'Tous les genres' : 'Tous les genres, choisi', onPress: () => applyGenre(null) },
      ...genres.map((g) => ({
        name: genre?.Id === g.Id ? `${g.Name}, choisi` : g.Name,
        onPress: () => applyGenre(g),
      })),
    ]);
  }

  // Chargement complet (spinner) à l'ouverture, au changement de tri et sur
  // « Réessayer ». `silent` (retour sur l'écran, après un favori ou un « vu ») :
  // on recharge TOUTE la plage déjà affichée d'un coup, sans démonter la liste
  // — défilement et focus TalkBack conservés ; un échec garde l'affichage.
  const load = useCallback(
    async ({ silent = false } = {}) => {
      const req = ++requestRef.current;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const limit = silent ? Math.max(PAGE_SIZE, itemsRef.current.length) : PAGE_SIZE;
        const r = await fetchPage(0, limit);
        if (req !== requestRef.current) return;
        reconcileFromServer(r.items);
        setItems(r.items);
        setTotal(r.total);
        setError(null);
        loadedForRef.current = loadKey;
        lastOkRef.current = Date.now();
        setStale(false);
      } catch (e) {
        if (req !== requestRef.current) return;
        if (!silent) {
          setOfflineError(!!e?.offline);
          setError(e.message || 'Serveur injoignable.');
        } else setStale(true); // l'affichage reste, l'échec est signalé
      } finally {
        if (!silent && req === requestRef.current) {
          setLoading(false);
          focusTitle();
        }
      }
    },
    [fetchPage, loadKey, focusTitle]
  );

  const reloadSilently = useCallback(() => load({ silent: true }), [load]);
  // Retour du réseau : la liste affichée se remet à jour en silence.
  useBackOnline(reloadSilently);
  // Après un favori ou un « vu », on recharge pour que les statuts annoncés
  // restent justes. L'état de téléchargement est suivi en direct (badge).
  const { actionsFor, hintFor } = useItemActions(reloadSilently);

  useFocusEffect(
    useCallback(() => {
      if (loadedForRef.current !== loadKey) load();
      // Fenêtre de fraîcheur : pas de rechargement si le dernier a réussi il y
      // a moins d'une minute (les statuts partagés gardent l'affichage juste).
      else if (shouldRefresh(lastOkRef.current, staleRef.current)) load({ silent: true });
      // Quitter l'écran rend caduque la requête en cours.
      return () => {
        requestRef.current += 1;
      };
    }, [load, loadKey])
  );

  async function loadMore() {
    if (loadingRef.current || loadingMore || items.length >= total) return;
    loadingRef.current = true;
    setLoadingMore(true);
    try {
      const r = await fetchPage(items.length);
      reconcileFromServer(r.items);
      setItems((prev) => [...prev, ...r.items]);
      setTotal(r.total);
    } catch {
      announce('Chargement de la suite impossible');
    } finally {
      loadingRef.current = false;
      setLoadingMore(false);
    }
  }

  function openItem(item) {
    markOpened(item.Id);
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

  const filtered = filter
    ? items.filter((i) => i.Name?.toLowerCase().includes(filter.toLowerCase()))
    : items;

  // Nombre de résultats annoncé 600 ms après la DERNIÈRE frappe dans le filtre
  // (et non à chaque lettre), seulement si le filtre a réellement changé.
  const filteredCount = filtered.length;
  const lastFilterRef = useRef(filter);
  useEffect(() => {
    if (lastFilterRef.current === filter) return undefined;
    const t = setTimeout(() => {
      lastFilterRef.current = filter;
      announce(
        `${filteredCount} élément${filteredCount > 1 ? 's' : ''}`
      );
    }, 600);
    return () => clearTimeout(t);
  }, [filter, filteredCount]);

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
    if (offlineError) {
      return (
        <ErrorView
          title="Hors ligne"
          message="Le serveur ne répond pas. Cette liste reviendra dès que le réseau sera de retour."
          onRetry={() => load()}
          hasLocalContent={Object.keys(downloads || {}).length > 0}
          onViewDownloads={() => navigation.navigate('Téléchargements')}
        />
      );
    }
    return <ErrorView message={error} onRetry={() => load()} />;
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
      // Pas de removeClippedSubviews : il détache les cartes hors écran, ce qui
      // peut bloquer le balayage TalkBack en fin de partie visible.
      ListHeaderComponent={
        <View>
          <StaleBanner visible={stale} />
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
                style={({ pressed }) => [styles.sortChip, sortKey === s.key && styles.sortChipActive, pressed && ui.pressed]}
                onPress={() => {
                  selectionFeedback();
                  setSortKey(s.key);
                  announce(s.a11y);
                }}
                android_ripple={ui.ripple}
                hitSlop={ui.hitSlop}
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
          {genres.length ? (
            <Pressable
              style={({ pressed }) => [
                styles.sortChip,
                styles.genreBtn,
                genre && styles.sortChipActive,
                pressed && ui.pressed,
              ]}
              onPress={chooseGenre}
              android_ripple={ui.ripple}
              hitSlop={ui.hitSlop}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={genre ? `Genre : ${genre.Name}. Changer de genre` : 'Filtrer par genre : tous les genres'}
            >
              <Text style={[styles.sortChipText, genre && styles.sortChipTextActive]} accessible={false}>
                {genre ? `Genre : ${genre.Name}` : 'Genre : tous'}
              </Text>
            </Pressable>
          ) : null}
          <Text ref={titleRef} style={styles.count}>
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
            <Text style={styles.loadingText} accessibilityLiveRegion="polite">Chargement de la suite…</Text>
          </View>
        ) : null
      }
      renderItem={({ item }) => (
        <MediaCard
          ref={refFor(item.Id)}
          item={item}
          onPress={() => openItem(item)}
          hint={hintFor(item)}
          trackDownload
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
    minHeight: 48,
    justifyContent: 'center',
  },
  sortChipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  genreBtn: { alignSelf: 'flex-start', marginBottom: spacing.sm },
  sortChipText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  sortChipTextActive: { color: colors.onAccent },
});
