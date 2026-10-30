import React, { useCallback } from 'react';
import { View, Text, SectionList, Pressable, StyleSheet, Alert } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useDownloads, useAllDownloadProgress } from '../context/DownloadContext';
import { useItemActions } from '../hooks/useItemActions';
import MediaCard from '../components/MediaCard';
import FolderCard from '../components/FolderCard';
import ProgressBar from '../components/ProgressBar';
import { useScreenFocus } from '../hooks/useA11yFocus';
import { useBackOnline } from '../hooks/useBackOnline';
import { colors, spacing, formatBytes, ui } from '../theme';
import { announce } from '../utils/announce';

// Nom complet d'une tâche en cours : « Série — Épisode 3, Titre » pour un
// épisode, le titre seul pour un film. Chaîne vide si l'élément est inconnu
// (y compris l'élément de repli sans Type d'une tâche sans métadonnées).
function displayName(item) {
  if (!item?.Name || !item.Type) return '';
  if (item.Type === 'Episode' && item.SeriesName) {
    const ep = item.IndexNumber != null ? `Épisode ${item.IndexNumber}, ` : '';
    return `${item.SeriesName} — ${ep}${item.Name}`;
  }
  return item.Name;
}

export default function DownloadsScreen({ navigation }) {
  const {
    downloads,
    activeIds,
    activeItems,
    paused,
    pauseDownload,
    resumeDownload,
    cancelDownload,
    removeDownload,
    refreshDownloadedUserData,
    totalBytes,
    otherAccountsBytes,
  } = useDownloads();
  // Seul écran qui suit TOUTES les progressions (bridées à 1 fois par seconde).
  const progress = useAllDownloadProgress();
  // Focus TalkBack : ligne « Stockage utilisé » à l'ouverture, carte ouverte au retour.
  const { titleRef, refFor, markOpened, focusCard } = useScreenFocus();
  // « Marquer comme vu / non vu » sur les films (hors ligne : gardé sur le téléphone).
  const { playedActionFor } = useItemActions(refreshDownloadedUserData);

  // Statut « vu / commencé » relu sur le serveur à chaque arrivée (sans bruit
  // hors ligne).
  useFocusEffect(
    useCallback(() => {
      refreshDownloadedUserData({ ifStale: true }); // fenêtre de fraîcheur : 1 min
    }, [refreshDownloadedUserData])
  );
  // Retour du réseau : statuts relus aussitôt (positions envoyées juste avant).
  useBackOnline(refreshDownloadedUserData);
  const done = Object.values(downloads).filter((d) => d.status === 'done');
  // `paused` range l'ÉLÉMENT lui-même ({ Id, Name… }), pas une entrée
  // { item } : lire p.item faisait planter l'écran dès qu'un téléchargement
  // était en pause. Élément sans nom (tâche reprise sans ses informations) :
  // libellé générique.
  const pausedList = Object.values(paused || {}).filter((p) => p?.Id);

  // Films à part ; séries regroupées en DOSSIERS (une entrée par série ayant au
  // moins un épisode téléchargé). On descend ensuite Saison → épisodes.
  const movies = done.filter((d) => d.item.Type !== 'Episode');
  const seriesMap = {};
  done
    .filter((d) => d.item.Type === 'Episode')
    .forEach((d) => {
      const name = d.item.SeriesName || 'Série';
      if (!seriesMap[name]) seriesMap[name] = { name, count: 0, seasons: new Set() };
      seriesMap[name].count++;
      seriesMap[name].seasons.add(d.item.SeasonName || 'Saison');
    });
  const seriesList = Object.values(seriesMap).sort((a, b) => a.name.localeCompare(b.name));

  const sections = [];
  if (seriesList.length) sections.push({ title: 'Séries', kind: 'series', data: seriesList });
  if (movies.length) {
    movies.sort((a, b) => (a.item.Name || '').localeCompare(b.item.Name || ''));
    sections.push({ title: 'Films', kind: 'movies', data: movies });
  }

  // Ordre des cartes à l'écran (dossiers de séries, puis films) : après une
  // suppression, le focus TalkBack va sur la carte suivante, sinon la
  // précédente, sinon le titre — au lieu de retomber au hasard.
  const cardKeys = [
    ...seriesList.map((s) => `serie:${s.name}`),
    ...movies.map((m) => m.item.Id),
  ];
  function neighbourOf(key) {
    const i = cardKeys.indexOf(key);
    return i < 0 ? null : cardKeys[i + 1] || cardKeys[i - 1] || null;
  }

  function confirmRemove(entry) {
    const next = neighbourOf(entry.item.Id);
    Alert.alert('Supprimer le téléchargement', `Supprimer « ${entry.item.Name} » du stockage local ?`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: async () => {
          await removeDownload(entry.item.Id);
          announce(`${entry.item.Name} supprimé du stockage`);
          focusCard(next);
        },
      },
    ]);
  }

  // Supprime d'un coup tous les épisodes téléchargés d'une série.
  function confirmRemoveSeries(seriesName) {
    const next = neighbourOf(`serie:${seriesName}`);
    const eps = done.filter(
      (d) => d.item.Type === 'Episode' && (d.item.SeriesName || 'Série') === seriesName
    );
    Alert.alert(
      'Supprimer toute la série',
      `Supprimer les ${eps.length} épisode${eps.length > 1 ? 's' : ''} téléchargé${
        eps.length > 1 ? 's' : ''
      } de « ${seriesName} » ?`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Supprimer',
          style: 'destructive',
          onPress: async () => {
            await Promise.all(eps.map((d) => removeDownload(d.item.Id)));
            announce(`${seriesName} supprimée du stockage`);
            focusCard(next);
          },
        },
      ]
    );
  }

  return (
    <SectionList
      style={styles.screen}
      contentContainerStyle={styles.content}
      sections={sections}
      keyExtractor={(item, index) => (item.item ? item.item.Id : `serie-${item.name}-${index}`)}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        <View>
          <Text
            ref={titleRef}
            style={styles.storage}
            accessibilityLabel={`Stockage utilisé : ${formatBytes(totalBytes)}, ${done.length} éléments${
              otherAccountsBytes > 0
                ? `, dont ${formatBytes(otherAccountsBytes)} pour d'autres comptes`
                : ''
            }`}
          >
            {formatBytes(totalBytes)} · {done.length} élément{done.length > 1 ? 's' : ''}
            {otherAccountsBytes > 0
              ? `\nAutres comptes : ${formatBytes(otherAccountsBytes)}`
              : ''}
          </Text>
          {activeIds.length > 0 ? (
            <View style={styles.activeBox}>
              <Text style={styles.activeTitle} accessibilityRole="header">
                Téléchargements en cours ({activeIds.length})
              </Text>
              {activeIds.map((id) => {
                const p = progress[id] ?? -1;
                const pctText = p >= 0 ? `${Math.round(p * 100)} %` : 'En cours…';
                const name = displayName(activeItems[id]);
                return (
                  <View key={id} style={styles.activeItem}>
                    {name ? (
                      <Text style={styles.activeName} numberOfLines={2} accessible={false}>
                        {name}
                      </Text>
                    ) : null}
                    <Text
                      style={styles.activePct}
                      // Version LUE par paliers de 10 % (comme les cartes) :
                      // TalkBack ne relit pas la ligne focalisée à chaque point.
                      // Le texte affiché reste au pourcentage exact.
                      accessibilityLabel={`${name || 'Téléchargement'} : ${
                        p >= 0 ? `${Math.floor(p * 10) * 10} pour cent` : 'en cours'
                      }`}
                    >
                      {pctText}
                    </Text>
                    <ProgressBar progress={p} />
                    <View style={styles.rowBtns}>
                      <Pressable
                        style={({ pressed }) => [styles.smallBtn, pressed && ui.pressed]}
                        android_ripple={ui.ripple}
                        hitSlop={ui.hitSlop}
                        onPress={() => pauseDownload(id)}
                        accessible={true}
                        accessibilityRole="button"
                        accessibilityLabel={`Mettre en pause ${name || 'ce téléchargement'}`}
                      >
                        <Text style={styles.smallBtnText} accessible={false}>
                          Pause
                        </Text>
                      </Pressable>
                      <Pressable
                        style={({ pressed }) => [styles.smallBtn, pressed && ui.pressed]}
                        android_ripple={ui.ripple}
                        hitSlop={ui.hitSlop}
                        onPress={() => cancelDownload(id)}
                        accessible={true}
                        accessibilityRole="button"
                        accessibilityLabel={`Annuler ${name || 'ce téléchargement'}`}
                      >
                        <Text style={styles.cancelText} accessible={false}>
                          Annuler
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          ) : null}
          {pausedList.length > 0 ? (
            <View style={styles.activeBox}>
              <Text style={styles.activeTitle} accessibilityRole="header">
                En pause ({pausedList.length})
              </Text>
              {pausedList.map((p) => (
                <View key={p.Id} style={styles.rowBtns}>
                  <Text style={styles.pausedName} numberOfLines={1}>
                    {displayName(p) || 'Téléchargement en pause'}
                  </Text>
                  <Pressable
                    style={({ pressed }) => [styles.smallBtn, pressed && ui.pressed]}
                    android_ripple={ui.ripple}
                    hitSlop={ui.hitSlop}
                    onPress={() => resumeDownload(p.Id)}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={`Reprendre le téléchargement de ${displayName(p) || 'cet élément'}`}
                  >
                    <Text style={styles.smallBtnText} accessible={false}>
                      Reprendre
                    </Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [styles.smallBtn, pressed && ui.pressed]}
                    android_ripple={ui.ripple}
                    hitSlop={ui.hitSlop}
                    onPress={() => cancelDownload(p.Id)}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={`Annuler le téléchargement de ${displayName(p) || 'cet élément'}`}
                  >
                    <Text style={styles.cancelText} accessible={false}>
                      Annuler
                    </Text>
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      }
      renderSectionHeader={({ section }) =>
        section.data.length ? (
          <Text style={styles.sectionHeader} accessibilityRole="header">
            {section.title}
          </Text>
        ) : null
      }
      ListEmptyComponent={
        <Text style={styles.empty}>Aucun téléchargement. Ouvre un film ou une série pour télécharger.</Text>
      }
      renderItem={({ item, section }) =>
        section.kind === 'series' ? (
          <FolderCard
            ref={refFor(`serie:${item.name}`)}
            title={item.name}
            subtitle={`${item.count} épisode${item.count > 1 ? 's' : ''}${
              item.seasons.size > 1 ? `, ${item.seasons.size} saisons` : ''
            }`}
            onPress={() => {
              markOpened(`serie:${item.name}`);
              navigation.navigate('DownloadFolder', { series: item.name });
            }}
            actions={[{ name: 'Supprimer toute la série', onPress: () => confirmRemoveSeries(item.name) }]}
          />
        ) : (
          <MediaCard
            ref={refFor(item.item.Id)}
            item={item.item}
            subtitleOverride={formatBytes(item.sizeBytes)}
            onPress={() => {
              markOpened(item.item.Id);
              navigation.navigate('Player', { itemId: item.item.Id });
            }}
            actions={[
              playedActionFor(item.item),
              { name: 'Supprimer le téléchargement', onPress: () => confirmRemove(item) },
            ]}
          />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  storage: { color: colors.textDim, fontSize: 15, marginTop: spacing.xs, marginBottom: spacing.lg },
  sectionHeader: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '800',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  empty: { color: colors.textDim, textAlign: 'center', marginTop: spacing.xl, fontSize: 16, lineHeight: 24 },
  activeBox: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.md,
    marginBottom: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  activeTitle: { color: colors.text, fontSize: 15, fontWeight: '700', marginBottom: spacing.sm },
  activeItem: { marginBottom: spacing.md },
  activeName: { color: colors.text, fontSize: 15, fontWeight: '600', marginBottom: 2 },
  activePct: { color: colors.accent, fontSize: 16, fontWeight: '700' },
  cancelText: { color: colors.danger, fontSize: 15, fontWeight: '600' },
  rowBtns: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flexWrap: 'wrap', marginTop: spacing.xs },
  smallBtn: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md, minHeight: 48, justifyContent: 'center' },
  smallBtnText: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  pausedName: { color: colors.text, fontSize: 15, flexShrink: 1 },
});
