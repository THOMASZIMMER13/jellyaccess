import React, { useCallback, useState } from 'react';
import { View, Text, SectionList, Pressable, StyleSheet, Alert } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useDownloads, useAllDownloadProgress, useDownloadRate } from '../context/DownloadContext';
import { useItemActions } from '../hooks/useItemActions';
import { useActionMenu } from '../context/ActionMenuContext';
import { rotorActions, runRotorAction } from '../utils/rotorActions';
import MediaCard from '../components/MediaCard';
import { QUEUED } from '../utils/downloadQueue';
import { etaText, secondsLeft } from '../utils/downloadEta';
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

// Petit bouton texte des blocs « en cours » / « en pause ». `expanded` : bouton
// qui déplie une liste (état lu par TalkBack).
function SmallButton({ label, a11y, onPress, danger, expanded }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.smallBtn, pressed && ui.pressed]}
      android_ripple={ui.ripple}
      hitSlop={ui.hitSlop}
      onPress={onPress}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11y || label}
      accessibilityState={expanded != null ? { expanded } : undefined}
    >
      <Text style={danger ? styles.cancelText : styles.smallBtnText} accessible={false}>
        {label}
      </Text>
    </Pressable>
  );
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
  const rateOf = useDownloadRate();
  // « encore 4 minutes » pour ces téléchargements réunis ; '' si on ne sait pas.
  const timeLeft = (ids) =>
    etaText(secondsLeft(ids.map((id) => progress[id] ?? -1), ids.map((id) => rateOf(id))));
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

  // ---- Téléchargements en cours / en pause, REGROUPÉS PAR SÉRIE ----
  // Un épisode par ligne (3 arrêts TalkBack chacun) rendait l'onglet très
  // lourd dès qu'une saison ou une série était en file. Une série = un bloc :
  // un texte, la barre de l'épisode en cours, « Tout mettre en pause » /
  // « Tout annuler », et le détail des épisodes seulement sur demande (un
  // arrêt par épisode, actions dans le menu). Un film reste sur sa ligne.
  const { pauseMany, resumeMany, cancelMany } = useDownloads();
  const showActionMenu = useActionMenu();
  const [openGroups, setOpenGroups] = useState({});

  function groupsOf(ids, itemOf) {
    const map = new Map();
    for (const id of ids) {
      const it = itemOf(id) || {};
      const sKey = it.Type === 'Episode' ? it.SeriesId || it.SeriesName : null;
      const key = sKey ? `s:${sKey}` : `i:${id}`;
      if (!map.has(key))
        map.set(key, { key, sKey, series: sKey ? it.SeriesName || 'Série' : null, items: [] });
      map.get(key).items.push({ id, item: it });
    }
    for (const g of map.values()) {
      g.items.sort(
        (x, y) =>
          (x.item.ParentIndexNumber ?? 0) - (y.item.ParentIndexNumber ?? 0) ||
          (x.item.IndexNumber ?? 0) - (y.item.IndexNumber ?? 0)
      );
    }
    return [...map.values()];
  }
  const activeGroups = groupsOf(activeIds, (id) => activeItems[id]);
  const pausedGroups = groupsOf(
    pausedList.map((p) => p.Id),
    (id) => paused[id]
  );

  const epLabel = (it) =>
    [it.ParentIndexNumber != null ? `saison ${it.ParentIndexNumber}` : null, it.IndexNumber != null ? `épisode ${it.IndexNumber}` : null]
      .filter(Boolean)
      .join(', ') || it.Name || 'épisode';
  const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

  function confirmCancel(what, ids, label) {
    Alert.alert('Annuler les téléchargements', `Annuler ${what} (${plural(ids.length, 'téléchargement')}) ?`, [
      { text: 'Non', style: 'cancel' },
      { text: 'Annuler les téléchargements', style: 'destructive', onPress: () => cancelMany(ids, label) },
    ]);
  }

  function renderActiveSingle(id) {
    const p = progress[id] ?? -1;
    const waiting = p === QUEUED;
    const left = p >= 0 ? timeLeft([id]) : '';
    const pctText =
      p >= 0 ? `${Math.round(p * 100)} %${left ? `, ${left}` : ''}` : waiting ? 'En attente' : 'En cours…';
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
          // Version LUE par paliers de 10 % (comme les cartes) : TalkBack ne
          // relit pas la ligne focalisée à chaque point.
          accessibilityLabel={`${name || 'Téléchargement'} : ${
            p >= 0
              ? `${Math.floor(p * 10) * 10} pour cent${left ? `, ${left}` : ''}`
              : waiting
                ? 'en attente'
                : 'en cours'
          }`}
        >
          {pctText}
        </Text>
        <ProgressBar progress={waiting ? 0 : p} />
        <View style={styles.rowBtns}>
          <SmallButton label="Pause" a11y={`Mettre en pause ${name || 'ce téléchargement'}`} onPress={() => pauseDownload(id)} />
          <SmallButton label="Annuler" a11y={`Annuler ${name || 'ce téléchargement'}`} danger onPress={() => cancelDownload(id)} />
        </View>
      </View>
    );
  }

  function renderActiveSeries(g) {
    const ids = g.items.map((x) => x.id);
    // Épisode en cours : d'abord celui qui avance, puis un démarré (taille
    // inconnue), sinon le premier de la file.
    const current =
      g.items.find((x) => (progress[x.id] ?? -1) >= 0) ||
      g.items.find((x) => (progress[x.id] ?? -1) === -1) ||
      g.items[0];
    const p = progress[current.id] ?? -1;
    const n = g.items.length;
    // « 3 sur 15 épisodes téléchargés » : déjà là + encore en file.
    const doneN = done.filter(
      (d) => d.item.Type === 'Episode' && (d.item.SeriesId || d.item.SeriesName) === g.sKey
    ).length;
    const tot = doneN + n;
    const restants = `${doneN} sur ${plural(tot, 'épisode')} téléchargé${tot > 1 ? 's' : ''}, ${n} restant${
      n > 1 ? 's' : ''
    }`;
    const what = p === QUEUED ? 'En attente' : 'En cours';
    // Pour TOUS les épisodes de la file, supposés de taille voisine.
    const eta = timeLeft(ids);
    const left = eta ? `, ${eta}${n > 1 ? ' en tout' : ''}` : '';
    const visible = `${g.series} : ${restants}${left}\n${what} : ${epLabel(current.item)}${p >= 0 ? `, ${Math.round(p * 100)} %` : ''}`;
    const a11y = `${g.series} : ${restants}${left}. ${what} : ${epLabel(current.item)}${
      p >= 0 ? `, ${Math.floor(p * 10) * 10} pour cent` : ''
    }`;
    const open = !!openGroups[g.key];
    return (
      <View key={g.key} style={styles.activeItem}>
        <Text style={styles.activeName} accessibilityLabel={a11y}>
          {visible}
        </Text>
        <ProgressBar progress={p === QUEUED ? 0 : p} />
        <View style={styles.rowBtns}>
          <SmallButton
            label="Tout mettre en pause"
            a11y={`Mettre en pause les ${plural(n, 'épisode')} de ${g.series}`}
            onPress={() => pauseMany(ids, g.series)}
          />
          <SmallButton
            label="Tout annuler"
            a11y={`Annuler les ${plural(n, 'épisode')} de ${g.series}`}
            danger
            onPress={() => confirmCancel(`les épisodes de ${g.series}`, ids, g.series)}
          />
        </View>
        <SmallButton
          label={open ? 'Masquer les épisodes' : `Voir les ${plural(n, 'épisode')}`}
          expanded={open}
          onPress={() => setOpenGroups((o) => ({ ...o, [g.key]: !open }))}
        />
        {open
          ? g.items.map(({ id, item }) => {
              const ep = progress[id] ?? -1;
              const state = ep >= 0 ? `${Math.round(ep * 100)} %` : ep === QUEUED ? 'en attente' : 'en cours';
              const name = `${epLabel(item)}${item.Name ? `, ${item.Name}` : ''}`;
              const acts = [
                { name: 'Mettre en pause', onPress: () => pauseDownload(id) },
                { name: 'Annuler le téléchargement', onPress: () => cancelDownload(id) },
              ];
              return (
                <Pressable
                  key={id}
                  style={({ pressed }) => [styles.epRow, pressed && ui.pressed]}
                  android_ripple={ui.ripple}
                  onPress={() => showActionMenu(name, acts)}
                  accessibilityActions={rotorActions(acts)}
                  onAccessibilityAction={(e) => runRotorAction(e, acts)}
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel={`${name}, ${ep >= 0 ? `${Math.floor(ep * 10) * 10} pour cent` : state}`}
                  accessibilityHint="Toucher deux fois pour mettre en pause ou annuler"
                >
                  <Text style={styles.pausedName} accessible={false}>
                    {name} — {state}
                  </Text>
                </Pressable>
              );
            })
          : null}
      </View>
    );
  }

  function renderPausedSingle(p) {
    return (
      <View key={p.Id} style={styles.rowBtns}>
        <Text style={styles.pausedName} numberOfLines={1}>
          {displayName(p) || 'Téléchargement en pause'}
        </Text>
        <SmallButton
          label="Reprendre"
          a11y={`Reprendre le téléchargement de ${displayName(p) || 'cet élément'}`}
          onPress={() => resumeDownload(p.Id)}
        />
        <SmallButton
          label="Annuler"
          a11y={`Annuler le téléchargement de ${displayName(p) || 'cet élément'}`}
          danger
          onPress={() => cancelDownload(p.Id)}
        />
      </View>
    );
  }

  function renderPausedSeries(g) {
    const ids = g.items.map((x) => x.id);
    const n = g.items.length;
    return (
      <View key={g.key} style={styles.activeItem}>
        <Text style={styles.activeName}>{`${g.series} : ${plural(n, 'épisode')} en pause`}</Text>
        <View style={styles.rowBtns}>
          <SmallButton
            label="Tout reprendre"
            a11y={`Reprendre les ${plural(n, 'épisode')} de ${g.series}`}
            onPress={() => resumeMany(ids, g.series)}
          />
          <SmallButton
            label="Tout annuler"
            a11y={`Annuler les ${plural(n, 'épisode')} en pause de ${g.series}`}
            danger
            onPress={() => confirmCancel(`les épisodes en pause de ${g.series}`, ids, g.series)}
          />
        </View>
      </View>
    );
  }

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
              {activeGroups.length > 1 ? (
                <View style={styles.rowBtns}>
                  <SmallButton
                    label="Tout mettre en pause"
                    a11y={`Tout mettre en pause, ${activeIds.length} téléchargements`}
                    onPress={() => pauseMany(activeIds, null)}
                  />
                  <SmallButton
                    label="Tout annuler"
                    a11y={`Tout annuler, ${activeIds.length} téléchargements`}
                    danger
                    onPress={() => confirmCancel('tous les téléchargements en cours', activeIds, null)}
                  />
                </View>
              ) : null}
              {activeGroups.map((g) => (g.series ? renderActiveSeries(g) : renderActiveSingle(g.items[0].id)))}
            </View>
          ) : null}
          {pausedList.length > 0 ? (
            <View style={styles.activeBox}>
              <Text style={styles.activeTitle} accessibilityRole="header">
                En pause ({pausedList.length})
              </Text>
              {pausedGroups.length > 1 ? (
                <View style={styles.rowBtns}>
                  <SmallButton
                    label="Tout reprendre"
                    a11y={`Tout reprendre, ${pausedList.length} téléchargements`}
                    onPress={() => resumeMany(pausedList.map((p) => p.Id), null)}
                  />
                  <SmallButton
                    label="Tout annuler"
                    a11y={`Tout annuler, ${pausedList.length} téléchargements en pause`}
                    danger
                    onPress={() =>
                      confirmCancel('tous les téléchargements en pause', pausedList.map((p) => p.Id), null)
                    }
                  />
                </View>
              ) : null}
              {pausedGroups.map((g) => (g.series ? renderPausedSeries(g) : renderPausedSingle(g.items[0].item)))}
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
  epRow: { paddingVertical: spacing.sm, minHeight: 48, justifyContent: 'center' },
});
