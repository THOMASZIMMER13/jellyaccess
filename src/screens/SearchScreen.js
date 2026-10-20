import React, { useState, useRef } from 'react';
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

  function onChange(text) {
    setTerm(text);
    clearTimeout(debounce.current);
    setError(null);
    if (text.trim().length < 2) {
      setResults([]);
      return;
    }
    debounce.current = setTimeout(async () => {
      setLoading(true);
      AccessibilityInfo.announceForAccessibility('Recherche en cours');
      try {
        const r = await api.search(auth.server, auth.token, auth.userId, text.trim());
        setResults(r);
        AccessibilityInfo.announceForAccessibility(
          r.length === 0 ? 'Aucun résultat' : `${r.length} résultat${r.length > 1 ? 's' : ''}`
        );
      } catch (e) {
        setResults([]);
        setError(e.message || 'Recherche impossible.');
      } finally {
        setLoading(false);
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
          <Text style={styles.loadingText} accessibilityLiveRegion="polite">
            Recherche en cours…
          </Text>
        </View>
      ) : null}
      <FlatList
        contentContainerStyle={styles.content}
        data={results}
        keyExtractor={(item) => item.Id}
        renderItem={({ item }) => (
          <MediaCard ref={refFor(item.Id)} item={item} onPress={() => openItem(item)} />
        )}
        ListEmptyComponent={
          error ? (
            <Text style={styles.error} accessibilityLiveRegion="assertive">
              {error}
            </Text>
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
  empty: { color: colors.textDim, textAlign: 'center', marginTop: spacing.xl, fontSize: 16 },
  error: {
    color: colors.danger,
    textAlign: 'center',
    marginTop: spacing.xl,
    fontSize: 16,
    lineHeight: 22,
  },
});
