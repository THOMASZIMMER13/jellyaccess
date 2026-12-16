import React, { useCallback, useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  Pressable,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import * as api from '../api/jellyfin';
import { searchDownloads } from '../utils/localSearch';
import MediaCard from '../components/MediaCard';
import { useScreenFocus } from '../hooks/useA11yFocus';
import { useBackOnline } from '../hooks/useBackOnline';
import { useItemActions } from '../hooks/useItemActions';
import StaleBanner from '../components/StaleBanner';
import { reconcileFromServer } from '../utils/statusStore';
import { shouldRefresh } from '../utils/freshness';
import { colors, spacing } from '../theme';
import { announce } from '../utils/announce';
import { listenOnce } from '../utils/voiceSearch';
import { tapFeedback } from '../utils/haptics';

export default function SearchScreen({ navigation, route }) {
  const { auth } = useAuth();
  const [term, setTerm] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // Dernière actualisation silencieuse en échec (« Hors ligne : contenu non
  // actualisé ») et heure de la dernière recherche réussie (fraîcheur).
  const [stale, setStale] = useState(false);
  const staleRef = useRef(false);
  staleRef.current = stale;
  const lastOkRef = useRef(0);
  // Résultats tirés des téléchargements (serveur injoignable) : en-tête et
  // message vide adaptés ; relancés sur le serveur au retour du réseau.
  const { downloads } = useDownloads();
  const downloadsRef = useRef(downloads);
  downloadsRef.current = downloads;
  const [offlineResults, setOfflineResults] = useState(false);
  const offlineRef = useRef(false);
  offlineRef.current = offlineResults;
  // Pas de titre à focaliser (le champ a `autoFocus`), mais au retour d'une
  // fiche ou du lecteur, TalkBack revient sur le résultat ouvert.
  const { refFor, markOpened } = useScreenFocus();
  const debounce = useRef(null);
  // Requête en cours : numéro (pour ignorer une réponse dépassée) et annulation.
  const requestIdRef = useRef(0);
  const abortRef = useRef(null);

  // Quitter l'écran annule la recherche en cours et le délai en attente.
  useEffect(
    () => () => {
      clearTimeout(debounce.current);
      abortRef.current?.abort();
    },
    []
  );

  // Dernier terme effectivement cherché avec succès (rafraîchissement au retour).
  const searchedRef = useRef('');

  // Lance une recherche. Toute nouvelle recherche rend caduque la précédente
  // (réponse ignorée et requête annulée) : une réponse lente ne peut plus
  // écraser la bonne.
  // `silent` (retour sur l'écran, après une action) : pas de spinner ni
  // d'annonce, la liste reste montée (focus et défilement gardés), et un échec
  // garde les résultats déjà affichés.
  async function runSearch(text, { silent = false } = {}) {
    const req = ++requestIdRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    if (!silent) {
      setLoading(true);
      announce('Recherche en cours');
    }
    try {
      const r = await api.search(auth.server, auth.token, auth.userId, text, {
        signal: controller.signal,
      });
      if (req !== requestIdRef.current) return; // réponse dépassée
      reconcileFromServer(r);
      setResults(r);
      setError(null);
      setStale(false);
      setOfflineResults(false);
      lastOkRef.current = Date.now();
      searchedRef.current = text;
      if (!silent) {
        announce(
          r.length === 0 ? 'Aucun résultat' : `${r.length} résultat${r.length > 1 ? 's' : ''}`
        );
      }
    } catch (e) {
      if (e?.aborted || req !== requestIdRef.current) return; // annulée : rien à dire
      if (silent) {
        // On garde ce qui est affiché ; l'échec est signalé, sauf sur des
        // résultats déjà tirés des téléchargements (déjà dits hors ligne).
        if (!offlineRef.current) setStale(true);
        return;
      }
      if (e?.offline) {
        // Serveur injoignable : on cherche dans les téléchargements.
        const local = searchDownloads(downloadsRef.current, text);
        setResults(local);
        setError(null);
        setStale(false);
        setOfflineResults(true);
        searchedRef.current = text; // relancée sur le serveur au retour du réseau
        announce(
          local.length === 0
            ? 'Hors ligne : aucun résultat dans tes téléchargements'
            : `Hors ligne : ${local.length} résultat${local.length > 1 ? 's' : ''} dans tes téléchargements`
        );
        return;
      }
      setResults([]);
      setOfflineResults(false);
      const msg = e.message || 'Recherche impossible.';
      setError(msg);
      announce(`Échec de la recherche : ${msg}`);
    } finally {
      if (req === requestIdRef.current) setLoading(false);
    }
  }

  function onChange(text) {
    setTerm(text);
    clearTimeout(debounce.current);
    setError(null);
    setStale(false);
    setOfflineResults(false);
    // Frappe : la recherche précédente est caduque dès maintenant.
    ++requestIdRef.current;
    abortRef.current?.abort();
    abortRef.current = null;
    if (text.trim().length < 2) {
      setResults([]);
      setLoading(false);
      searchedRef.current = '';
      return;
    }
    debounce.current = setTimeout(() => runSearch(text.trim()), 400);
  }

  // Résultats à jour (vu, favori, progression) sans démonter la liste.
  const refreshSilently = () => {
    if (searchedRef.current) runSearch(searchedRef.current, { silent: true });
  };
  const refreshRef = useRef(refreshSilently);
  refreshRef.current = refreshSilently;
  // Retour du réseau : la recherche en cours se relance en silence.
  useBackOnline(refreshSilently);

  // Retour sur l'écran (depuis une fiche, le lecteur, un autre onglet).
  useFocusEffect(
    useCallback(() => {
      // Fenêtre de fraîcheur : pas de relance si la dernière recherche a
      // réussi il y a moins d'une minute.
      // Résultats hors ligne : on retente toujours le serveur.
      if (shouldRefresh(lastOkRef.current, staleRef.current || offlineRef.current)) refreshRef.current();
    }, [])
  );

  // Mêmes actions qu'à l'accueil (appui long) ; après une action côté serveur,
  // les résultats sont rafraîchis en silence.
  const { actionsFor, hintFor } = useItemActions(refreshSilently);

  function openItem(item) {
    markOpened(item.Id);
    if (item.Type === 'Movie' || item.Type === 'Episode') {
      navigation.navigate('Player', { itemId: item.Id });
    } else {
      navigation.navigate('Detail', { itemId: item.Id, title: item.Name });
    }
  }

  // Recherche vocale : reconnaissance vocale d'Android, puis recherche du
  // texte reconnu (bouton « Recherche vocale », ou raccourci de l'icône).
  async function voiceSearch() {
    try {
      const text = await listenOnce();
      if (!text) {
        announce('Recherche vocale annulée');
        return;
      }
      announce(`Recherche de ${text}`);
      onChange(text);
    } catch (e) {
      console.warn('[recherche vocale] indisponible', e?.message);
      announce("Recherche vocale indisponible : aucun service de reconnaissance vocale sur ce téléphone");
    }
  }
  const voiceSearchRef = useRef(voiceSearch);
  voiceSearchRef.current = voiceSearch;
  const voiceParam = route?.params?.voice;
  useEffect(() => {
    if (voiceParam) voiceSearchRef.current();
  }, [voiceParam]);

  return (
    <View style={styles.screen}>
      <View style={styles.searchBar}>
        <Pressable
          style={({ pressed }) => [styles.voiceBtn, pressed && { opacity: 0.75 }]}
          onPress={() => {
            tapFeedback();
            voiceSearch();
          }}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Recherche vocale"
          accessibilityHint="Dicter le titre à rechercher"
        >
          <Text style={styles.voiceBtnText} accessible={false}>🎤  Recherche vocale</Text>
        </Pressable>
        <TextInput
          style={styles.input}
          value={term}
          onChangeText={onChange}
          placeholder="Rechercher un film, une série…"
          placeholderTextColor={colors.textDim}
          accessibilityLabel="Champ de recherche"
          autoCorrect={false}
          autoFocus
          returnKeyType="search"
        />
      </View>
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.accent} />
          {/* « Recherche en cours » est annoncé par runSearch : pas de liveRegion. */}
          <Text style={styles.loadingText}>Recherche en cours…</Text>
        </View>
      ) : null}
      <FlatList
        contentContainerStyle={styles.content}
        data={results}
        keyExtractor={(item) => item.Id}
        renderItem={({ item }) => (
          // Comme à l'accueil : état de téléchargement en direct, actions par
          // appui long, aide adaptée.
          <MediaCard
            ref={refFor(item.Id)}
            item={item}
            onPress={() => openItem(item)}
            hint={hintFor(item)}
            trackDownload
            actions={actionsFor(item)}
          />
        )}
        // En-tête des résultats : visible, et repère pour la navigation par
        // en-têtes de TalkBack (le nombre n'était qu'annoncé).
        ListHeaderComponent={
          results.length ? (
            <>
              <StaleBanner visible={stale} />
              <Text style={styles.resultsHeader} accessibilityRole="header">
                {results.length} résultat{results.length > 1 ? 's' : ''}
                {offlineResults ? ' dans tes téléchargements (hors ligne)' : ''}
              </Text>
            </>
          ) : null
        }
        ListEmptyComponent={
          error ? (
            // Annoncée dans runSearch : pas de liveRegion (doublon).
            <Text style={styles.error}>{error}</Text>
          ) : !loading && term.trim().length >= 2 ? (
            <Text style={styles.empty}>
              {offlineResults ? 'Hors ligne : aucun résultat dans tes téléchargements.' : 'Aucun résultat.'}
            </Text>
          ) : null
        }
        keyboardShouldPersistTaps="handled"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  searchBar: { padding: spacing.lg, paddingBottom: spacing.sm },
  voiceBtn: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    padding: spacing.md,
    minHeight: 48,
    justifyContent: 'center',
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  voiceBtnText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  input: {
    backgroundColor: colors.surface,
    color: colors.text,
    borderRadius: 10,
    padding: spacing.md,
    fontSize: 17,
    borderWidth: 1,
    borderColor: colors.border,
  },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  loading: { alignItems: 'center', marginTop: spacing.lg },
  loadingText: { color: colors.textDim, marginTop: spacing.sm, fontSize: 15 },
  resultsHeader: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
  },
  empty: { color: colors.textDim, textAlign: 'center', marginTop: spacing.xl, fontSize: 16 },
  error: {
    color: colors.danger,
    textAlign: 'center',
    marginTop: spacing.xl,
    fontSize: 16,
    lineHeight: 22,
  },
});
