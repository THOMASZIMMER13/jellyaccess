import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  AccessibilityInfo,
  Alert,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { useLiveTV } from '../context/LiveTVContext';
import { useA11yFocus } from '../hooks/useA11yFocus';
import { colors, spacing } from '../theme';

export default function LiveTVScreen({ navigation }) {
  const { channels, source, ready, importText, clear } = useLiveTV();
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const titleRef = useA11yFocus();

  // Import depuis un fichier .m3u choisi dans l'app Fichiers.
  async function importFile() {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ['audio/x-mpegurl', 'application/x-mpegurl', 'application/vnd.apple.mpegurl', '*/*'],
        copyToCacheDirectory: true,
      });
      if (res.canceled || !res.assets?.[0]) return;
      setBusy(true);
      const asset = res.assets[0];
      const text = await FileSystem.readAsStringAsync(asset.uri);
      const n = importText(text, asset.name || 'Fichier M3U');
      AccessibilityInfo.announceForAccessibility(`${n} chaînes importées`);
    } catch (e) {
      Alert.alert('Import impossible', e.message || 'Fichier illisible.');
    } finally {
      setBusy(false);
    }
  }

  // Import depuis une URL (la plupart des abonnements IPTV en fournissent une).
  function importUrl() {
    Alert.prompt?.('Importer depuis une URL', 'Colle l’adresse de ta playlist M3U', async (url) => {
      if (!url) return;
      try {
        setBusy(true);
        const resp = await fetch(url.trim());
        const text = await resp.text();
        const n = importText(text, 'Playlist en ligne');
        AccessibilityInfo.announceForAccessibility(`${n} chaînes importées`);
      } catch (e) {
        Alert.alert('Import impossible', e.message || 'URL injoignable.');
      } finally {
        setBusy(false);
      }
    });
  }

  const filtered = useMemo(() => {
    if (!filter.trim()) return channels;
    const f = filter.toLowerCase();
    return channels.filter(
      (c) => c.name?.toLowerCase().includes(f) || c.group?.toLowerCase().includes(f)
    );
  }, [channels, filter]);

  if (!ready) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
      </View>
    );
  }

  // Aucune playlist : écran d'accueil avec les boutons d'import.
  if (!channels.length) {
    return (
      <View style={styles.empty}>
        <Text ref={titleRef} style={styles.title} accessibilityRole="header">
          TV en direct
        </Text>
        <Text style={styles.hint}>
          Importe une playlist IPTV au format M3U pour regarder tes chaînes en direct.
        </Text>
        <Pressable
          style={styles.primaryBtn}
          onPress={importFile}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Importer un fichier M3U depuis l'app Fichiers"
        >
          <Text style={styles.primaryBtnText} accessible={false}>
            Importer un fichier M3U
          </Text>
        </Pressable>
        <Pressable
          style={styles.secondaryBtn}
          onPress={importUrl}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Importer une playlist depuis une adresse internet"
        >
          <Text style={styles.secondaryBtnText} accessible={false}>
            Importer depuis une URL
          </Text>
        </Pressable>
        {busy ? <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.lg }} /> : null}
      </View>
    );
  }

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={filtered}
      keyExtractor={(item, i) => `${item.url}-${i}`}
      initialNumToRender={15}
      windowSize={7}
      removeClippedSubviews
      ListHeaderComponent={
        <View>
          <Text ref={titleRef} style={styles.title} accessibilityRole="header">
            TV en direct
          </Text>
          <Text style={styles.sourceLine}>
            {source?.name} · {channels.length} chaînes
          </Text>
          <TextInput
            style={styles.filter}
            value={filter}
            onChangeText={setFilter}
            placeholder="Filtrer les chaînes…"
            placeholderTextColor={colors.textDim}
            accessibilityLabel="Filtrer les chaînes par nom ou groupe"
            autoCorrect={false}
          />
          <View style={styles.rowBtns}>
            <Pressable
              style={styles.smallBtn}
              onPress={importFile}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Remplacer la playlist par un nouveau fichier M3U"
            >
              <Text style={styles.smallBtnText} accessible={false}>
                Changer de playlist
              </Text>
            </Pressable>
            <Pressable
              style={styles.smallBtn}
              onPress={() =>
                Alert.alert('Supprimer la playlist', 'Retirer toutes les chaînes ?', [
                  { text: 'Annuler', style: 'cancel' },
                  { text: 'Supprimer', style: 'destructive', onPress: clear },
                ])
              }
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Supprimer la playlist"
            >
              <Text style={[styles.smallBtnText, { color: colors.danger }]} accessible={false}>
                Supprimer
              </Text>
            </Pressable>
          </View>
          <Text style={styles.count} accessibilityLiveRegion="polite">
            {filtered.length} chaîne{filtered.length > 1 ? 's' : ''}
          </Text>
        </View>
      }
      renderItem={({ item, index }) => (
        <Pressable
          style={styles.channel}
          onPress={() => navigation.navigate('LivePlayer', { index: channels.indexOf(item) })}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`${item.name}${item.group && item.group !== 'Autres' ? ', ' + item.group : ''}`}
          accessibilityHint="Toucher deux fois pour regarder en direct"
        >
          <Text style={styles.channelName} numberOfLines={2} accessible={false}>
            {item.name}
          </Text>
          {item.group && item.group !== 'Autres' ? (
            <Text style={styles.channelGroup} numberOfLines={1} accessible={false}>
              {item.group}
            </Text>
          ) : null}
        </Pressable>
      )}
      ListEmptyComponent={<Text style={styles.hint}>Aucune chaîne ne correspond.</Text>}
    />
  );
}

const styles = StyleSheet.create({
  list: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  empty: { flex: 1, backgroundColor: colors.bg, padding: spacing.xl, justifyContent: 'center' },
  title: { color: colors.text, fontSize: 28, fontWeight: '800', marginBottom: spacing.sm },
  hint: { color: colors.textDim, fontSize: 16, lineHeight: 23, marginBottom: spacing.xl },
  sourceLine: { color: colors.textDim, fontSize: 14, marginBottom: spacing.md },
  primaryBtn: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    padding: spacing.lg,
    alignItems: 'center',
    minHeight: 56,
    justifyContent: 'center',
  },
  primaryBtnText: { color: colors.onAccent, fontSize: 18, fontWeight: '700' },
  secondaryBtn: {
    marginTop: spacing.md,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: 12,
    padding: spacing.lg,
    alignItems: 'center',
    minHeight: 52,
    justifyContent: 'center',
  },
  secondaryBtnText: { color: colors.accent, fontSize: 16, fontWeight: '700' },
  filter: {
    backgroundColor: colors.surface,
    color: colors.text,
    borderRadius: 10,
    padding: spacing.md,
    fontSize: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rowBtns: { flexDirection: 'row', gap: spacing.lg, marginTop: spacing.md },
  smallBtn: { paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center' },
  smallBtnText: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  count: { color: colors.textDim, fontSize: 14, marginTop: spacing.sm, marginBottom: spacing.sm },
  channel: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 56,
    justifyContent: 'center',
  },
  channelName: { color: colors.text, fontSize: 17, fontWeight: '600' },
  channelGroup: { color: colors.textDim, fontSize: 14, marginTop: 2 },
});
