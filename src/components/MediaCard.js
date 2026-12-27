import React, { useRef, useState } from 'react';
import { View, Text, Pressable, Image, StyleSheet } from 'react-native';
import { colors, spacing, formatDuration, moreActionsHint, ui } from '../theme';
import { imageUrl } from '../api/jellyfin';
import { useAuth } from '../context/AuthContext';
import { useActionMenu } from '../context/ActionMenuContext';
import { useDownloads, useItemProgress } from '../context/DownloadContext';
import { useItemStatus } from '../hooks/useItemStatus';
import ProgressBar from './ProgressBar';
import { QUEUED } from '../utils/downloadQueue';
import { rotorActions, runRotorAction } from '../utils/rotorActions';

// Une ligne d'élément (film, série, épisode) — grande zone tactile, libellé TalkBack riche.
/**
 * `actions` : actions secondaires (`[{ name, onPress }]`), ouvertes dans le
 * menu d'actions par appui long (TalkBack : toucher deux fois et maintenir).
 * Elles évitent d'ajouter des boutons visibles après chaque carte, ce qui
 * alourdirait la navigation au balayage. Les mêmes actions sont dans
 * le ROTOR du lecteur d'écran (utils/rotorActions).
 */
/**
 * `trackDownload` : la carte affiche ET annonce elle-même l'état de
 * téléchargement de l'élément (« ✓ Téléchargé », « Téléchargement 42 % »).
 * Elle s'abonne à SA seule progression : pendant un téléchargement, seule cette
 * carte se met à jour, pas l'écran entier. Un `badge` explicite reste prioritaire.
 */
// `ref` (React 19 : simple prop) : transmis au bouton de la carte, pour que
// l'écran puisse y replacer le focus TalkBack au retour (useScreenFocus).
function MediaCard({
  ref,
  item,
  onPress,
  subtitleOverride,
  badge: badgeProp,
  actions,
  hint,
  trackDownload,
}) {
  const { auth } = useAuth();
  const showActionMenu = useActionMenu();
  const { isDownloaded } = useDownloads();
  const tracked = !!trackDownload && (item.Type === 'Movie' || item.Type === 'Episode');
  const progress = useItemProgress(tracked ? item.Id : null);
  let badge = badgeProp;
  // Version LUE du badge : pourcentage par paliers de 10 %, pour que TalkBack
  // ne relise pas la carte focalisée à chaque point gagné. L'affichage reste exact.
  let badgeA11y = badgeProp;
  if (!badge && tracked) {
    if (isDownloaded(item.Id)) {
      badge = '✓ Téléchargé';
      badgeA11y = 'téléchargé';
    } else if (progress === QUEUED) {
      badge = 'Téléchargement en attente';
      badgeA11y = 'téléchargement en attente';
    } else if (progress !== undefined) {
      badge = progress >= 0 ? `Téléchargement ${Math.round(progress * 100)} %` : 'Téléchargement en cours';
      badgeA11y =
        progress >= 0
          ? `téléchargement ${Math.floor(progress * 10) * 10} pour cent`
          : 'téléchargement en cours';
    }
  }
  const [imgFailed, setImgFailed] = useState(false);
  // Actions les plus récentes : le menu d'appui long les relit en direct, donc
  // un menu ouvert suit l'état (ex. téléchargement qui se termine).
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const tag = item.ImageTags?.Primary;
  const uri = auth && tag && !imgFailed ? imageUrl(auth.server, item.Id, tag) : null;

  const typeLabel =
    item.Type === 'Series' ? 'Série' :
    item.Type === 'Movie' ? 'Film' :
    item.Type === 'Episode' ? 'Épisode' :
    item.Type === 'Season' ? 'Saison' : '';

  // Statut effectif : changement fait à la main n'importe où (favori, vu),
  // serveur, et position gardée sur le téléphone — suivi en direct dans tous
  // les onglets.
  const status = useItemStatus(item);
  const played = status.played;
  const favorite = status.favorite;
  // Progression en cours : utile à entendre pour savoir où on en est.
  const pct = status.percent;
  // Série ou saison : le nombre d'épisodes non vus (donné par le serveur) dit
  // mieux où on en est qu'un pourcentage.
  const isShowFolder = item.Type === 'Series' || item.Type === 'Season';
  const unplayedCount = isShowFolder && !played ? item.UserData?.UnplayedItemCount || 0 : 0;
  const inProgress = !played && pct > 0 && !isShowFolder;
  const unplayedText = unplayedCount
    ? `${unplayedCount} épisode${unplayedCount > 1 ? 's' : ''} non vu${unplayedCount > 1 ? 's' : ''}`
    : null;

  // Pour un épisode : saison + numéro — surtout utile dans « Reprendre la
  // lecture » pour savoir OÙ on en est (ex. « saison 1, épisode 3 »).
  const seasonNum = item.ParentIndexNumber;
  const epNum = item.IndexNumber;
  const episodeBits = [];
  if (item.Type === 'Episode') {
    if (seasonNum != null) episodeBits.push(`saison ${seasonNum}`);
    if (epNum != null) episodeBits.push(`épisode ${epNum}`);
  }

  const parts = [];
  if (typeLabel) parts.push(typeLabel);
  parts.push(item.Name);
  if ((item.Type === 'Episode' || item.Type === 'Season') && item.SeriesName) {
    parts.push(`de ${item.SeriesName}`);
  }
  // Saison/épisode annoncés seulement si aucun sous-titre explicite (la fiche
  // série passe déjà « Épisode N » via subtitleOverride).
  if (!subtitleOverride && episodeBits.length) parts.push(...episodeBits);
  if (subtitleOverride) parts.push(subtitleOverride);
  const duration = formatDuration(item.RunTimeTicks);
  if (duration) parts.push(duration);
  // Statuts annoncés : sans eux, impossible de savoir ce qu'on a déjà regardé.
  if (played) parts.push('vu');
  else if (inProgress) parts.push(`commencé, ${Math.round(pct)} pour cent`);
  if (unplayedText) parts.push(unplayedText);
  if (favorite) parts.push('favori');
  if (badgeA11y) parts.push(badgeA11y);
  const a11yLabel = parts.join(', ');

  const visualSubtitle =
    subtitleOverride ||
    (item.Type === 'Episode'
      ? [item.SeriesName, episodeBits.join(', ')].filter(Boolean).join(' — ')
      : item.Type === 'Season'
        ? [typeLabel, item.SeriesName].filter(Boolean).join(' — ')
        : typeLabel);

  const marks = [
    played ? 'Vu' : inProgress ? `${Math.round(pct)} %` : unplayedText,
    favorite ? 'Favori' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Pressable
      ref={ref}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      onPress={onPress}
      onLongPress={
        actions?.length ? () => showActionMenu(item.Name, () => actionsRef.current) : undefined
      }
      android_ripple={{ color: 'rgba(255,255,255,0.08)' }}
      accessibilityActions={rotorActions(actions)}
      onAccessibilityAction={(e) => runRotorAction(e, actionsRef.current)}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      accessibilityHint={
        (hint || 'Toucher deux fois pour ouvrir') + (actions?.length ? `. ${moreActionsHint}` : '')
      }
      accessibilityState={{ selected: favorite }}
    >
      <View style={styles.thumbWrap} accessible={false}>
        {/* Le placeholder reste dessous : il tient lieu d'image le temps du
            chargement, et définitivement si celui-ci échoue. */}
        <View style={[styles.thumb, styles.thumbEmpty]}>
          <Text style={styles.thumbEmptyText}>{item.Name?.[0]?.toUpperCase() || '?'}</Text>
        </View>
        {uri ? (
          <Image
            source={{ uri }}
            style={[styles.thumb, styles.thumbOverlay]}
            accessible={false}
            // Propriété propre à iOS (inversion intelligente des couleurs),
            // sans effet sur Android : gardée pour la branche iOS (main).
            accessibilityIgnoresInvertColors={true}
            onError={() => setImgFailed(true)}
          />
        ) : null}
      </View>
      <View style={styles.body}>
        {/* numberOfLines élevé : laisse la place au texte agrandi (Dynamic Type). */}
        <Text style={styles.name} numberOfLines={4}>
          {item.Name}
        </Text>
        {visualSubtitle ? (
          <Text style={styles.subtitle} numberOfLines={2}>
            {visualSubtitle}
          </Text>
        ) : null}
        {marks ? <Text style={styles.marks}>{marks}</Text> : null}
        {badge ? <Text style={styles.badge}>{badge}</Text> : null}
        {/* Téléchargement en cours : fine barre sous le pourcentage (visuelle,
            le pourcentage est déjà lu dans le libellé de la carte). */}
        {!badgeProp && tracked && progress !== undefined && !isDownloaded(item.Id) ? (
          <ProgressBar progress={progress} />
        ) : null}
      </View>
    </Pressable>
  );
}

// Noms des actions, dans l'ordre : ce que l'appui long proposera.
function sameActionNames(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]?.name !== b[i]?.name) return false;
  }
  return true;
}

// Les écrans recréent `onPress` et `actions` à chaque rendu (fonctions
// fléchées) : une comparaison par défaut re-rendrait toutes les cartes à
// chaque changement d'état de l'écran. On compare ce qui change l'affichage
// ou l'annonce TalkBack ; `onPress` est ignoré (il ne dépend que de l'élément,
// comparé par identité : un rechargement fournit de nouveaux objets).
// L'état de téléchargement est suivi par la carte elle-même (abonnements).
function propsEqual(prev, next) {
  return (
    prev.item === next.item &&
    prev.ref === next.ref &&
    prev.badge === next.badge &&
    prev.hint === next.hint &&
    prev.subtitleOverride === next.subtitleOverride &&
    prev.trackDownload === next.trackDownload &&
    sameActionNames(prev.actions, next.actions)
  );
}

export default React.memo(MediaCard, propsEqual);

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: spacing.sm,
    marginBottom: spacing.sm,
    alignItems: 'center',
    overflow: 'hidden',
    ...ui.shadow,
  },
  pressed: { backgroundColor: colors.surfaceAlt },
  thumbWrap: { width: 64, height: 90 },
  thumb: { width: 64, height: 90, borderRadius: 8, backgroundColor: colors.surfaceAlt },
  thumbOverlay: { position: 'absolute', top: 0, left: 0 },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  thumbEmptyText: { color: colors.textDim, fontSize: 28, fontWeight: '700' },
  body: { flex: 1, marginLeft: spacing.md },
  name: { color: colors.text, fontSize: 17, fontWeight: '600' },
  subtitle: { color: colors.textDim, fontSize: 14, marginTop: 2 },
  marks: { color: colors.accent, fontSize: 13, marginTop: 3, fontWeight: '600' },
  badge: { color: colors.success, fontSize: 13, marginTop: 4, fontWeight: '600' },
});
