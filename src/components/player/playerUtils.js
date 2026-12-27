/**
 * Fonctions du lecteur vidéo indépendantes de l'écran : choix des pistes,
 * métadonnées, recherche de l'épisode suivant. Sorties de PlayerScreen sans
 * modification.
 */
import { useCallback, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';
import * as api from '../../api/jellyfin';
import { sameLanguage, seasonNumber } from '../../utils/mediaUtils';

// La piste audiodescription peut être choisie deux fois pour le même épisode :
// par le serveur au chargement, puis retrouvée par le téléphone quand le média
// est prêt. On ne l'annonce qu'UNE fois par épisode (`ref` = dernier épisode annoncé).
export function announceAudioDescriptionOnce(ref, itemId) {
  if (ref.current === itemId) return;
  ref.current = itemId;
  AccessibilityInfo.announceForAccessibility('Piste audiodescription sélectionnée');
}

// Flux d'un type (« Audio », « Subtitle ») INTÉGRÉS au fichier, dans l'ordre du
// serveur : ce sont ceux qu'ExoPlayer expose en lecture directe.
export function embeddedStreams(item, type) {
  return (item?.MediaStreams || []).filter((s) => s.Type === type && !s.IsExternal);
}

// Piste du lecteur correspondant au flux serveur `index` : même rang parmi les
// flux intégrés du même type. Prudence : si les nombres diffèrent, ou si les
// langues connues ne concordent pas, on ne devine pas (null) plutôt que de
// choisir la mauvaise piste.
export function matchPlayerTrack(playerTracks, streams, index) {
  if (index == null || index < 0) return null;
  const pos = streams.findIndex((s) => s.Index === index);
  if (pos < 0 || !playerTracks || playerTracks.length !== streams.length) return null;
  const t = playerTracks[pos];
  if (t?.language && streams[pos].Language && !sameLanguage(t.language, streams[pos].Language)) {
    return null;
  }
  return t || null;
}

// Fonction à identité STABLE qui appelle toujours la version la plus récente
// de `fn` : permet au panneau d'options mémoïsé de ne pas se re-rendre à chaque
// rendu du lecteur.
export function useStableCallback(fn) {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback((...args) => ref.current(...args), []);
}

// Métadonnées affichées et annoncées sur l'écran verrouillé / la notification.
export function buildMetadata(it) {
  return {
    title: it.Name,
    artist:
      it.Type === 'Episode'
        ? `${it.SeriesName || ''}${it.IndexNumber ? ` — épisode ${it.IndexNumber}` : ''}`.trim()
        : 'JellyAccess',
  };
}

// Traces de l'enchaînement automatique, lisibles dans `adb logcat -s
// ReactNativeJS:*` : pour comprendre un épisode suivant qui ne démarre pas
// (écran verrouillé). Discrètes, sans effet sur la lecture.
export function traceNext(msg) {
  console.log(`[enchaînement] ${msg}`);
}

// Hors ligne : épisode TÉLÉCHARGÉ qui suit `current` — le suivant de la même
// saison parmi les fichiers présents, sinon l'épisode 1 de la saison
// suivante. Repli quand le serveur ne peut pas donner la liste.
export function findNextDownloaded(downloads, current) {
  if (!current || current.Type !== 'Episode' || current.IndexNumber == null) return null;
  // Saisons comparées par NUMÉRO, jamais par nom : le serveur peut dire
  // « Season 2 » et le téléchargement « Saison 2 ». Numéro donné par le serveur,
  // sinon tiré du nom. 999 = sans numéro (spéciaux…) : noms comparés.
  const seasonOf = (e) => e.ParentIndexNumber ?? seasonNumber(e.SeasonName);
  const curSeason = seasonOf(current);
  let best = null; // même saison, épisode suivant
  let bestNextSeason = null; // sinon : premier épisode de la saison suivante
  for (const d of Object.values(downloads || {})) {
    const it = d?.item;
    if (d?.status !== 'done' || !it || it.Type !== 'Episode' || it.Id === current.Id) continue;
    if (it.SeriesName !== current.SeriesName || it.IndexNumber == null) continue;
    const s = seasonOf(it);
    if (s === curSeason && (s !== 999 || it.SeasonName === current.SeasonName)) {
      if (it.IndexNumber <= current.IndexNumber) continue;
      if (!best || it.IndexNumber < best.IndexNumber) best = it;
    } else {
      // Saison suivante : son premier épisode seulement (pas de saut plus loin).
      if (curSeason === 999 || curSeason === 0 || s !== curSeason + 1) continue;
      if (it.IndexNumber === 1) bestNextSeason = it;
    }
  }
  return best || bestNextSeason;
}

// Épisode suivant d'après le serveur : le suivant de la saison, ou, en fin de
// saison, le premier épisode de la saison suivante (dans l'ordre, et non le
// « prochain non vu » de NextUp, qui sauterait des épisodes lors d'un
// re-visionnage). Les spéciaux (saison 0) ne sont pas enchaînés depuis une
// saison normale.
export async function findNextServerEpisode(a, it) {
  const eps = await api.getEpisodes(a.server, a.token, a.userId, it.SeriesId, it.SeasonId);
  const idx = eps.findIndex((e) => e.Id === it.Id);
  if (idx < 0) return null;
  if (idx < eps.length - 1) return eps[idx + 1];
  const seasons = await api.getSeasons(a.server, a.token, a.userId, it.SeriesId);
  const sIdx = seasons.findIndex((s) => s.Id === it.SeasonId);
  if (sIdx < 0) return null;
  const fromSpecials = seasons[sIdx].IndexNumber === 0;
  for (let i = sIdx + 1; i < seasons.length; i++) {
    if (seasons[i].IndexNumber === 0 && !fromSpecials) continue;
    const next = await api.getEpisodes(a.server, a.token, a.userId, it.SeriesId, seasons[i].Id);
    if (next.length) return next[0];
  }
  return null;
}
