import React, { useCallback, useState } from 'react';
import { View, Text, FlatList, StyleSheet, ActivityIndicator } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import { colors, spacing } from '../theme';

function orderViews(views) {
  return [...views].sort((a, b) => {
    const aAD = /audiodescription/i.test(a.Name) ? 0 : 1;
    const bAD = /audiodescription/i.test(b.Name) ? 0 : 1;
    return aAD - bAD;
  });
}

export default function LibraryScreen({ navigation }) {
  const { auth } = useAuth();
  const [views, setViews] = useState([]);
  const [loading, setLoading] = useState(true);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      setLoading(true);
      api
        .getViews(auth.server, auth.token, auth.userId)
        .then((v) => alive && setViews(orderViews(v)))
        .catch(() => {})
        .finally(() => alive && setLoading(false));
      return () => {
        alive = false;
      };
    }, [auth])
  );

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
      data={views}
      keyExtractor={(item) => item.Id}
      ListHeaderComponent={
        <Text style={styles.header} accessibilityRole="header">
          Bibliothèques
        </Text>
      }
      renderItem={({ item }) => (
        <MediaCard
          item={item}
          onPress={() => navigation.navigate('LibraryItems', { parentId: item.Id, title: item.Name })}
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
});
