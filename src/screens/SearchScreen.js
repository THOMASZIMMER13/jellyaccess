import React, { useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  AccessibilityInfo,
} from 'react-native';
import { useAuth } from '../context/AuthContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import { useScreenFocus } from '../hooks/useA11yFocus';
import { colors, spacing } from '../theme';

export default function SearchScreen({ navigation }) {
  const { auth } = useAuth();
  const [term, setTerm] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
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

  function onChange(text) {
    setTerm(text);
    clearTimeout(debounce.current);
    setError(null);
    // Toute frappe rend caduque la recherche précédente (réponse ignorée et
    // requête annulée) : une réponse lente ne peut plus écraser la bonne.
    const req = ++requestIdRef.current;
    abortRef.current?.abort();
    abortRef.current = null;
    if (text.trim().length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }
    debounce.current = setTimeout(async () => {
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      AccessibilityInfo.announceForAccessibility('Recherche en cours');
      try {
        const r = await api.search(auth.server, auth.token, auth.userId, text.trim(), {
          signal: controller.signal,
        });
        if (req !== requestIdRef.current) return; // réponse dépassée
        setResults(r);
        AccessibilityInfo.announceForAccessibility(
          r.length === 0 ? 'Aucun résultat' : `${r.length} résultat${r.length > 1 ? 's' : ''}`
        );
      } catch (e) {
        if (e?.aborted || req !== requestIdRef.current) return; // annulée : rien à dire
        setResults([]);
        const msg = e.message || 'Recherche impossible.';
        setError(msg);
        AccessibilityInfo.announceForAccessibility(`Échec de la recherche : ${msg}`);
      } finally {
        if (req === requestIdRef.current) setLoading(false);
      }
    }, 400);
  }

  function openItem(item) {
    markOpened(item.Id);
    if (item.Type === 'Movie' || item.Type === 'Episode') {
      navigation.navigate('Player', { itemId: item.Id });
    } else {
      navigation.navigate('Detail', { itemId: item.Id, title: item.Name });
    }
  }

  return (
    <View style={styles.screen}>
      <View style={styles.searchBar}>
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
          {/* « Recherche en cours » est annoncé par onChange : pas de liveRegion. */}
          <Text style={styles.loadingText}>Recherche en cours…</Text>
        </View>
      ) : null}
      <FlatList
        contentContainerStyle={styles.content}
        data={results}
        keyExtractor={(item) => item.Id}
        renderItem={({ item }) => (
          <MediaCard ref={refFor(item.Id)} item={item} onPress={() => openItem(item)} />
        )}
        // En-tête des résultats : visible, et repère pour la navigation par
        // en-têtes de TalkBack (le nombre n'était qu'annoncé).
        ListHeaderComponent={
          results.length ? (
            <Text style={styles.resultsHeader} accessibilityRole="header">
              {results.length} résultat{results.length > 1 ? 's' : ''}
            </Text>
          ) : null
        }
        ListEmptyComponent={
          error ? (
            // Annoncée dans onChange : pas de liveRegion (doublon).
            <Text style={styles.error}>{error}</Text>
          ) : !loading && term.trim().length >= 2 ? (
            <Text style={styles.empty}>Aucun résultat.</Text>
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
