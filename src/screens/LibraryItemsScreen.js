import React, { useCallback, useLayoutEffect, useState } from 'react';
import { View, Text, FlatList, StyleSheet, ActivityIndicator, TextInput } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import { colors, spacing } from '../theme';

export default function LibraryItemsScreen({ route, navigation }) {
  const { auth } = useAuth();
  const { parentId, title } = route.params;
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');

  useLayoutEffect(() => {
    navigation.setOptions({ title: title || 'Bibliothèque' });
  }, [navigation, title]);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      setLoading(true);
      api
        .getItems(auth.server, auth.token, auth.userId, {
          ParentId: parentId,
          SortBy: 'SortName',
          SortOrder: 'Ascending',
          Fields: 'PrimaryImageAspectRatio',
        })
        .then((r) => alive && setItems(r))
        .catch(() => {})
        .finally(() => alive && setLoading(false));
      return () => {
        alive = false;
      };
    }, [auth, parentId])
  );

  function openItem(item) {
    if (item.Type === 'Movie') {
      navigation.navigate('Player', { itemId: item.Id });
    } else {
      navigation.navigate('Detail', { itemId: item.Id, title: item.Name });
    }
  }

  const filtered = filter
    ? items.filter((i) => i.Name?.toLowerCase().includes(filter.toLowerCase()))
    : items;

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={filtered}
      keyExtractor={(item) => item.Id}
      ListHeaderComponent={
        <TextInput
          style={styles.filter}
          value={filter}
          onChangeText={setFilter}
          placeholder="Filtrer par nom…"
          placeholderTextColor={colors.textDim}
          accessibilityLabel="Filtrer la liste par nom"
          autoCorrect={false}
        />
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
});
