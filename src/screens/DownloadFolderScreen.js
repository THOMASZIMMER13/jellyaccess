import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  SectionList,
  StyleSheet,
  Alert,
} from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useDownloads } from '../context/DownloadContext';
import { useItemActions } from '../hooks/useItemActions';
import { useActionMenu } from '../context/ActionMenuContext';
import { rotorActions, runRotorAction } from '../utils/rotorActions';
import MediaCard from '../components/MediaCard';
import { seasonNumber, frenchSeasonName } from '../utils/mediaUtils';
import { useScreenFocus } from '../hooks/useA11yFocus';
import { useBackOnline } from '../hooks/useBackOnline';
import { selectionFeedback } from '../utils/haptics';
import { colors, spacing, formatBytes, ui, moreActionsHint } from '../theme';
import { announce } from '../utils/announce';

/**
 * Contenu d'un dossier de SÉRIE téléchargée : ses saisons sous forme de menus
 * déroulants (accordéons) — toucher une saison la déplie sur place pour montrer
 * ses épisodes téléchargés. Entièrement accessible : l'état déplié/replié est
 * annoncé (accessibilityState). Un dossier/saison vide disparaît tout seul.
 */
export default function DownloadFolderScreen({ route, navigation }) {
  const { downloads, removeDownload, refreshDownloadedUserData } = useDownloads();
  const showActionMenu = useActionMenu();
  // « Marquer comme vu / non vu » (hors ligne : gardé sur le téléphone) ; après
  // un changement côté serveur, le statut des téléchargements est relu.
  const { playedActionFor } = useItemActions(refreshDownloadedUserData);
  const { series } = route.params;
  const [open, setOpen] = useState({}); // { [seasonName]: true }
  // Focus TalkBack : en-tête « Série, N saisons » à l'ouverture, épisode ouvert au retour.
  const { titleRef, refFor, markOpened, focusCard } = useScreenFocus();
  const isFocused = useIsFocused();

  // Statut « vu / commencé » relu sur le serveur à chaque arrivée (sans bruit
  // hors ligne).
  useFocusEffect(
    useCallback(() => {
      refreshDownloadedUserData({ ifStale: true }); // fenêtre de fraîcheur : 1 min
    }, [refreshDownloadedUserData])
  );
  // Retour du réseau : statuts relus aussitôt (positions envoyées juste avant).
  useBackOnline(refreshDownloadedUserData);

  useLayoutEffect(() => {
    navigation.setOptions({ title: series });
  }, [navigation, series]);

  const episodes = Object.values(downloads).filter(
    (d) =>
      d.status === 'done' &&
      d.item.Type === 'Episode' &&
      (d.item.SeriesName || 'Série') === series
  );

  // Regroupe par saison, triées par numéro, épisodes triés par index.
  const map = {};
  episodes.forEach((d) => {
    // « Season 5 » (anciens téléchargements) et « Saison 5 » : même saison.
    const s = frenchSeasonName(d.item.SeasonName) || 'Saison';
    if (!map[s]) map[s] = { name: s, num: seasonNumber(s), items: [] };
    map[s].items.push(d);
  });
  const seasons = Object.values(map).sort((a, b) => a.num - b.num);
  seasons.forEach((s) => s.items.sort((a, b) => (a.item.IndexNumber || 0) - (b.item.IndexNumber || 0)));

  // Chaque saison est une section ; ses données ne sont visibles que dépliée.
  const sections = seasons.map((s) => ({
    name: s.name,
    count: s.items.length,
    data: open[s.name] ? s.items : [],
  }));

  function toggle(name) {
    selectionFeedback();
    setOpen((o) => ({ ...o, [name]: !o[name] }));
  }

  // Dossier vidé (dernier épisode supprimé ici, ou effacé après visionnage
  // pendant la lecture) : retour à l'onglet Téléchargements, annoncé. Si
  // l'écran n'est pas affiché à ce moment-là, c'est fait à son retour.
  const hadContentRef = useRef(seasons.length > 0);
  if (seasons.length > 0) hadContentRef.current = true;
  useEffect(() => {
    if (!isFocused || seasons.length > 0 || !hadContentRef.current) return;
    hadContentRef.current = false;
    // Ouvert aussi depuis une fiche hors ligne (Accueil, Bibliothèque,
    // Recherche) : le retour mène alors à l'écran précédent, pas aux
    // téléchargements.
    const fromDownloads = navigation.getState?.()?.routes?.[0]?.name === 'DownloadsMain';
    announce(
      fromDownloads ? `Dossier ${series} vide, retour aux téléchargements` : `Dossier ${series} vide, retour`
    );
    if (navigation.canGoBack()) navigation.goBack();
  }, [isFocused, seasons.length, series, navigation]);

  function confirmRemove(entry) {
    // Élément qui recevra le focus après la suppression : l'épisode suivant de
    // la même saison, sinon le précédent ; à défaut, le titre.
    const season = seasons.find((s) => s.items.includes(entry));
    const list = season ? season.items : [];
    const i = list.indexOf(entry);
    const neighbour = list[i + 1] || list[i - 1] || null;
    Alert.alert('Supprimer le téléchargement', `Supprimer « ${entry.item.Name} » du stockage local ?`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: async () => {
          await removeDownload(entry.item.Id);
          announce(`${entry.item.Name} supprimé du stockage`);
          focusCard(neighbour ? neighbour.item.Id : null);
        },
      },
    ]);
  }

  // Supprime d'un coup tous les épisodes téléchargés d'une saison.
  function confirmRemoveSeason(seasonName) {
    const eps = episodes.filter((d) => (frenchSeasonName(d.item.SeasonName) || 'Saison') === seasonName);
    Alert.alert(
      'Supprimer la saison',
      `Supprimer les ${eps.length} épisode${eps.length > 1 ? 's' : ''} téléchargé${
        eps.length > 1 ? 's' : ''
      } de « ${seasonName} » ?`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Supprimer',
          style: 'destructive',
          onPress: async () => {
            await Promise.all(eps.map((d) => removeDownload(d.item.Id)));
            announce(`${seasonName} supprimée du stockage`);
            focusCard(null); // titre (ou retour automatique si le dossier est vide)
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
      keyExtractor={(d) => d.item.Id}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        seasons.length ? (
          <Text ref={titleRef} style={styles.header} accessibilityRole="header">
            {`${series}, ${seasons.length} saison${seasons.length > 1 ? 's' : ''}`}
          </Text>
        ) : null
      }
      ListEmptyComponent={<Text style={styles.empty}>Aucune saison téléchargée.</Text>}
      renderSectionHeader={({ section }) => {
        const expanded = !!open[section.name];
        const seasonActions = [
          { name: 'Supprimer la saison', onPress: () => confirmRemoveSeason(section.name) },
        ];
        return (
          <Pressable
            style={({ pressed }) => [styles.season, expanded && styles.seasonOpen, pressed && ui.pressed]}
            onPress={() => toggle(section.name)}
            onLongPress={() => showActionMenu(section.name, seasonActions)}
            accessibilityActions={rotorActions(seasonActions)}
            onAccessibilityAction={(e) => runRotorAction(e, seasonActions)}
            android_ripple={ui.ripple}
            hitSlop={ui.hitSlop}
            accessible={true}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            accessibilityLabel={`${section.name}, ${section.count} épisode${section.count > 1 ? 's' : ''} téléchargé${section.count > 1 ? 's' : ''}`}
            accessibilityHint={
              (expanded ? 'Toucher pour replier' : 'Toucher pour afficher les épisodes') +
              `. ${moreActionsHint}`
            }
          >
            <Text style={styles.seasonText} accessible={false}>
              {section.name} · {section.count} épisode{section.count > 1 ? 's' : ''}
            </Text>
            <Text style={styles.chevron} accessible={false}>{expanded ? '▾' : '▸'}</Text>
          </Pressable>
        );
      }}
      renderItem={({ item: entry }) => (
        <View style={styles.episodeWrap}>
          <MediaCard
            ref={refFor(entry.item.Id)}
            item={entry.item}
            subtitleOverride={`Épisode ${entry.item.IndexNumber ?? '?'} · ${formatBytes(entry.sizeBytes)}`}
            onPress={() => {
              markOpened(entry.item.Id);
              navigation.navigate('Player', { itemId: entry.item.Id });
            }}
            actions={[
              playedActionFor(entry.item),
              { name: 'Supprimer le téléchargement', onPress: () => confirmRemove(entry) },
            ]}
          />
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  empty: { color: colors.textDim, textAlign: 'center', marginTop: spacing.xl, fontSize: 16 },
  header: { color: colors.text, fontSize: 22, fontWeight: '800', marginBottom: spacing.sm },
  season: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: spacing.md,
    marginTop: spacing.sm,
    minHeight: 56,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    ...ui.shadow,
  },
  seasonOpen: { borderColor: colors.accent },
  seasonText: { color: colors.text, fontSize: 17, fontWeight: '700' },
  chevron: { color: colors.accent, fontSize: 20, fontWeight: '700' },
  // Léger retrait des épisodes sous la saison dépliée.
  episodeWrap: { paddingLeft: spacing.sm, marginTop: spacing.xs },
});
