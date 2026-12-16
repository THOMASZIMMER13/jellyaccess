import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useDownloads, useItemProgress, useAllDownloadProgress } from '../context/DownloadContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import ErrorView from '../components/ErrorView';
import StaleBanner from '../components/StaleBanner';
import { shouldRefresh } from '../utils/freshness';
import { useScreenFocus } from '../hooks/useA11yFocus';
import { useBackOnline } from '../hooks/useBackOnline';
import { useItemActions } from '../hooks/useItemActions';
import AdminItemTools from '../components/AdminItemTools';
import { useStatusVersion } from '../hooks/useItemStatus';
import { forgetLocalProgress } from '../utils/localProgress';
import {
  statusOf,
  setStatusOverride,
  clearStatusOverride,
  reconcileFromServer,
} from '../utils/statusStore';
import { tapFeedback, selectionFeedback } from '../utils/haptics';
import { colors, spacing, formatDuration, ui } from '../theme';
import { announce } from '../utils/announce';
import { QUEUED } from '../utils/downloadQueue';

// `ref` (React 19 : simple prop) : focus TalkBack replacé sur ce bouton après
// une suppression groupée.
// `progress` (comme dans Lissen) : pendant un téléchargement, le bouton LUI-MÊME
// devient la barre de progression — il se remplit de gauche à droite (0..1,
// < 0 = avancement inconnu : rempli atténué). null : bouton normal.
function DownloadButton({ label, a11y, onPress, small, ref, progress = null }) {
  const busy = progress != null;
  const pct = busy && progress >= 0 ? Math.max(0, Math.min(1, progress)) : null;
  return (
    <Pressable
      ref={ref}
      style={({ pressed }) => [
        styles.dlBtn,
        small && styles.dlBtnSmall,
        busy && styles.dlBtnBusy,
        pressed && ui.pressed,
      ]}
      onPress={() => {
        tapFeedback();
        onPress();
      }}
      android_ripple={ui.ripple}
      hitSlop={ui.hitSlop}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11y || label}
    >
      {busy ? (
        <View
          style={[
            styles.dlFill,
            { width: pct != null ? `${Math.round(pct * 100)}%` : '100%' },
            pct == null && styles.dlFillUnknown,
          ]}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
        />
      ) : null}
      <Text style={[styles.dlBtnText, small && styles.dlBtnTextSmall]} accessible={false}>{label}</Text>
    </Pressable>
  );
}

// Bouton de téléchargement du FILM : seul ce bouton s'abonne à la progression,
// la fiche ne se re-rend pas à chaque avancée du téléchargement.
// Téléchargé : le bouton devient « Supprimer le film téléchargé » (avec
// confirmation), puis redevient « Télécharger ce film ».
function MovieDownloadButton({ itemId, downloaded, onDownload, onRemove }) {
  const p = useItemProgress(itemId);
  let label = 'Télécharger ce film';
  let a11y;
  if (downloaded) label = 'Supprimer le film téléchargé';
  else if (p === QUEUED) {
    label = 'Téléchargement en attente';
    a11y = 'Téléchargement en attente';
  } else if (p !== undefined) {
    label = p >= 0 ? `Téléchargement ${Math.round(p * 100)} %` : 'Téléchargement en cours…';
    // Lu par paliers de 10 % : le bouton focalisé n'est pas relu à chaque point.
    a11y = p >= 0 ? `Téléchargement ${Math.floor(p * 10) * 10} pour cent` : 'Téléchargement en cours';
  }
  return (
    <DownloadButton
      label={label}
      a11y={a11y}
      progress={!downloaded && p !== undefined ? p : null}
      onPress={() => {
        if (downloaded) onRemove();
        else if (p === undefined) onDownload();
        else if (a11y) announce(a11y);
      }}
    />
  );
}

// Bouton visible SOUS chaque épisode, qui suit son état : « Télécharger
// l'épisode », puis le bouton se remplit (« Téléchargement 42 % »), puis
// « Supprimer l'épisode » (avec confirmation). Seul ce bouton s'abonne à la
// progression de l'épisode. Le libellé lu nomme l'épisode : TalkBack le
// présente juste après la carte.
function EpisodeDownloadButton({ ep, downloaded, onDownload, onRemove }) {
  const p = useItemProgress(ep.Id);
  const which = `épisode ${ep.IndexNumber ?? ''}`.trim();
  let label;
  let a11y;
  if (downloaded) {
    label = "Supprimer l'épisode";
    a11y = `Supprimer l'${which} téléchargé, ${ep.Name}`;
  } else if (p === QUEUED) {
    label = 'Téléchargement en attente';
    a11y = `Téléchargement de l'${which} en attente`;
  } else if (p !== undefined) {
    label = p >= 0 ? `Téléchargement ${Math.round(p * 100)} %` : 'Téléchargement en cours…';
    a11y = `Téléchargement de l'${which} en cours${p >= 0 ? `, ${Math.floor(p * 10) * 10} pour cent` : ''}`;
  } else {
    label = "Télécharger l'épisode";
    a11y = `Télécharger l'${which}, ${ep.Name}`;
  }
  return (
    <DownloadButton
      label={label}
      a11y={a11y}
      small
      progress={!downloaded && p !== undefined ? p : null}
      onPress={() => {
        if (downloaded) onRemove(ep);
        else if (p === undefined) onDownload(ep);
        else announce(a11y);
      }}
    />
  );
}

// Bouton(s) de téléchargement d'un GROUPE d'épisodes : une saison dépliée
// (`epIds` : ses épisodes) ou toute la série (`seriesId`). Seul ce composant
// suit la progression (au plus une fois par seconde) : la fiche ne se re-rend
// pas, le focus et le défilement restent en place.
//  - en cours (au moins un épisode du groupe en cours ou en file) : le bouton
//    principal devient la barre de progression, « Saison 1 : 3 sur 10
//    épisodes, 37 % » (lu par paliers de 10 %) ; fin annoncée une fois ;
//  - sinon : télécharger (tout / le reste), supprimer (tout / ce qui est là).
// Clés fixes (main / second) : React garde le bouton principal monté d'un état
// à l'autre, et le focus TalkBack avec lui.
const plural = (k) => `${k} épisode${k > 1 ? 's' : ''}`;
function GroupDownloadButtons({ kind, name, epIds, seriesId, total, loading, small, mainRef, onDownload, onRemove }) {
  const { downloads, activeIds, activeItems, isDownloaded } = useDownloads();
  const progress = useAllDownloadProgress();
  const isSeason = kind === 'season';
  const doneIds = isSeason
    ? loading
      ? []
      : epIds.filter((id) => isDownloaded(id))
    : Object.values(downloads || {})
        .filter((d) => d.status === 'done' && d.item?.SeriesId === seriesId)
        .map((d) => d.item.Id);
  const activeInGroup = (activeIds || []).filter((id) =>
    isSeason ? epIds.includes(id) : activeItems?.[id]?.SeriesId === seriesId
  );
  const what = isSeason ? name : 'Série';

  // Fin du lot : annoncée une fois, seulement si tout ce qui était en cours est
  // bien arrivé (pas après une annulation).
  const prevActiveRef = useRef([]);
  const activeKey = activeInGroup.join(',');
  useEffect(() => {
    const prev = prevActiveRef.current;
    prevActiveRef.current = activeInGroup;
    if (prev.length && !activeInGroup.length && prev.every((id) => isDownloaded(id))) {
      announce(isSeason ? `${name} : téléchargement terminé` : `${name} : série téléchargée`);
    }
    // activeKey résume activeInGroup (nouveau tableau à chaque rendu).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  if (activeInGroup.length) {
    const batch = doneIds.length + activeInGroup.length;
    const sum = activeInGroup.reduce((acc, id) => acc + (progress[id] > 0 ? progress[id] : 0), 0);
    const frac = batch > 0 ? (doneIds.length + sum) / batch : 0;
    const label = `${what} : ${doneIds.length} sur ${plural(batch)}, ${Math.round(frac * 100)} %`;
    const a11y = `Téléchargement en cours. ${what} : ${doneIds.length} sur ${plural(batch)}, ${
      Math.floor(frac * 10) * 10
    } pour cent`;
    return (
      <>
        <DownloadButton key="main" ref={mainRef} label={label} a11y={a11y} progress={frac} small={small} onPress={() => announce(a11y)} />
      </>
    );
  }

  const n = doneIds.length;
  const downloadAll = isSeason ? 'Télécharger la saison' : 'Télécharger la série entière';
  const removeAll = isSeason ? 'Supprimer la saison téléchargée' : 'Supprimer la série téléchargée';
  if (n === 0) {
    return (
      <>
        <DownloadButton key="main" ref={mainRef} label={downloadAll} onPress={onDownload} small={small} />
      </>
    );
  }
  if (total > 0 && n >= total) {
    return (
      <>
        <DownloadButton key="main" ref={mainRef} label={`${removeAll} (${plural(n)})`} onPress={() => onRemove(doneIds)} small={small} />
      </>
    );
  }
  const rest = total > 0 ? total - n : 0;
  return (
    <>
      <DownloadButton
        key="main"
        ref={mainRef}
        label={
          rest === 1
            ? "Télécharger l'épisode restant"
            : rest > 0
              ? `Télécharger les ${plural(rest)} restants`
              : downloadAll
        }
        onPress={onDownload}
        small={small}
      />
      <DownloadButton
        key="second"
        label={`Supprimer les ${plural(n)} téléchargé${n > 1 ? 's' : ''}${!isSeason && total > 0 ? ` sur ${total}` : ''}`}
        onPress={() => onRemove(doneIds)}
        small={small}
      />
    </>
  );
}

// Boutons « Marquer vu » / « Favori ». Composant du MODULE (et non défini dans
// DetailScreen) : React le met à jour sans le démonter, le focus TalkBack posé
// sur l'un des boutons ne saute plus à chaque re-rendu de la fiche.
function StatusButtons({ played, favorite, onToggleWatched, onToggleFavorite }) {
  return (
    <View style={styles.statusRow}>
      <Pressable
        style={({ pressed }) => [styles.statusBtn, played && styles.statusBtnActive, pressed && ui.pressed]}
        onPress={() => {
          selectionFeedback();
          onToggleWatched();
        }}
        android_ripple={ui.ripple}
        hitSlop={ui.hitSlop}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel={played ? 'Marquer comme non vu' : 'Marquer comme vu'}
        accessibilityState={{ selected: played }}
      >
        <Text style={[styles.statusText, played && styles.statusTextActive]} accessible={false}>
          {played ? 'Vu' : 'Marquer vu'}
        </Text>
      </Pressable>
      <Pressable
        style={({ pressed }) => [styles.statusBtn, favorite && styles.statusBtnActive, pressed && ui.pressed]}
        onPress={() => {
          selectionFeedback();
          onToggleFavorite();
        }}
        android_ripple={ui.ripple}
        hitSlop={ui.hitSlop}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel={favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
        accessibilityState={{ selected: favorite }}
      >
        <Text style={[styles.statusText, favorite && styles.statusTextActive]} accessible={false}>
          {favorite ? 'Favori' : 'Ajouter aux favoris'}
        </Text>
      </Pressable>
    </View>
  );
}

// Note sur 10, une décimale, virgule française (8,0).
function formatRating(r) {
  return (Math.round(r * 10) / 10).toFixed(1).replace('.', ',');
}

// Ligne courte sous le titre : années, statut, classification, note. Lue
// avec des virgules, affichée avec des points médians.
function InfoHead({ item }) {
  const bits = [];
  const start = item.ProductionYear;
  const end = item.EndDate ? new Date(item.EndDate).getFullYear() : null;
  if (item.Type === 'Series' && start && end && end !== start) bits.push(`${start} – ${end}`);
  else if (start) bits.push(String(start));
  if (item.Type === 'Series' && item.Status === 'Ended') bits.push('série terminée');
  if (item.Type === 'Series' && item.Status === 'Continuing') bits.push('en production');
  if (item.OfficialRating) bits.push(`classification ${item.OfficialRating}`);
  if (item.CommunityRating) bits.push(`note ${formatRating(item.CommunityRating)} sur 10`);
  if (!bits.length) return null;
  return (
    <Text style={styles.info} accessibilityLabel={bits.join(', ').replace(' – ', ' à ')}>
      {bits.join(' · ')}
    </Text>
  );
}

// Détails après les boutons : genres, chaîne ou studio, réalisation,
// distribution (8 premiers acteurs, avec leur rôle).
const MAX_ACTORS = 8;
function InfoDetails({ item }) {
  const lines = [];
  if (item.Genres?.length) lines.push(`Genres : ${item.Genres.join(', ')}`);
  const studios = (item.Studios || []).map((s) => s.Name).filter(Boolean);
  if (studios.length) lines.push(`${item.Type === 'Series' ? 'Chaîne' : 'Studio'} : ${studios.join(', ')}`);
  const people = item.People || [];
  const directors = people.filter((p) => p.Type === 'Director').map((p) => p.Name);
  if (directors.length) lines.push(`Réalisation : ${directors.join(', ')}`);
  const actors = people.filter((p) => p.Type === 'Actor');
  if (actors.length) {
    const shown = actors
      .slice(0, MAX_ACTORS)
      .map((p) => (p.Role ? `${p.Name} (${p.Role})` : p.Name))
      .join(', ');
    const more = actors.length - MAX_ACTORS;
    lines.push(`Avec : ${shown}${more > 0 ? `, et ${more} autre${more > 1 ? 's' : ''}` : ''}`);
  }
  if (!lines.length) return null;
  return (
    <View style={styles.infoBlock}>
      {lines.map((l) => (
        <Text key={l} style={styles.info}>
          {l}
        </Text>
      ))}
    </View>
  );
}

export default function DetailScreen({ route, navigation }) {
  const { auth } = useAuth();
  const { downloads, downloadMany, isDownloaded, removeDownload } = useDownloads();
  // Téléchargements du compte actif, lus par le chargement quand le serveur ne
  // répond pas (fiche construite depuis le téléphone).
  const downloadsRef = useRef(downloads);
  downloadsRef.current = downloads;
  // Téléchargement unitaire (film, épisode) par le code partagé : annonce
  // « Téléchargement de … lancé » et annonce vocale en cas d'échec ; action à
  // 3 états des épisodes (télécharger / annuler / supprimer).
  const { startDownload, downloadActionFor, actionsFor, hintFor, confirmDeleteDownload } = useItemActions();
  // Statuts partagés (changements faits à la main ailleurs, positions gardées
  // sur le téléphone) : la fiche se re-rend quand l'un change, pour que « vu »
  // et « favori » (boutons, actions des épisodes) disent la même chose que les
  // cartes de tous les onglets.
  useStatusVersion();
  const playedNow = (it) => statusOf(it).played;
  const favoriteNow = (it) => statusOf(it).favorite;
  const { itemId, title } = route.params;
  const { titleRef, refFor, markOpened, focusTitle, focusCard } = useScreenFocus();
  const loadedRef = useRef(false); // la fiche a déjà été affichée une fois

  const [item, setItem] = useState(null);
  // Titres similaires proposés par le serveur (films et séries).
  const [similar, setSimilar] = useState([]);
  const [seasons, setSeasons] = useState([]);
  // Saisons en ACCORDÉON : chaque saison se déplie sur place (comme l'onglet
  // Téléchargements). Épisodes chargés à la première ouverture.
  const [openSeasons, setOpenSeasons] = useState({}); // { [seasonId]: true }
  const [episodesBySeason, setEpisodesBySeason] = useState({}); // { [seasonId]: Episode[] }
  const episodesRef = useRef(episodesBySeason);
  episodesRef.current = episodesBySeason;
  const [loadingSeasons, setLoadingSeasons] = useState({}); // { [seasonId]: true }
  const [loading, setLoading] = useState(true);
  // Erreur de chargement (serveur injoignable…) : affichée avec « Réessayer »
  // au lieu d'un spinner qui tournerait indéfiniment.
  const [error, setError] = useState(null);
  // Dernière actualisation silencieuse en échec : ligne « Hors ligne : contenu
  // non actualisé » ; heure du dernier chargement réussi (fenêtre de fraîcheur).
  const [stale, setStale] = useState(false);
  const staleRef = useRef(false);
  staleRef.current = stale;
  const lastOkRef = useRef(0);

  useLayoutEffect(() => {
    navigation.setOptions({ title: title || 'Détail' });
  }, [navigation, title]);

  // Chargement de la fiche. Renvoie la fonction d'annulation (utilisée par
  // useFocusEffect).
  //  - complet (ouverture, « Réessayer ») : spinner, saisons repliées ;
  //  - `silent` (retour depuis le lecteur…) : la fiche reste affichée, les
  //    saisons ouvertes le restent, et les épisodes des saisons déjà chargées
  //    sont rechargés en arrière-plan (statut « vu », progression). Un échec
  //    garde simplement l'affichage.
  const load = useCallback(
    ({ silent = false } = {}) => {
      let alive = true;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      (async () => {
        const it = await api.getItem(auth.server, auth.token, auth.userId, itemId);
        if (!alive) return;
        reconcileFromServer([it]);
        setItem(it);
        setError(null);
        if (it.Type === 'Movie' || it.Type === 'Series') {
          // Sans bloquer la fiche ; un échec laisse simplement la section absente.
          api
            .getSimilar(auth.server, auth.token, auth.userId, it.Id)
            .then((list) => {
              if (!alive) return;
              reconcileFromServer(list);
              setSimilar(list);
            })
            .catch(() => {});
        }
        // Un dossier ou une collection n'a pas de saisons : on renvoie vers
        // l'écran de liste, qui prend son nom comme en-tête.
        if (it.IsFolder && it.Type !== 'Series') {
          navigation.replace('LibraryItems', { parentId: it.Id, title: it.Name });
          return;
        }
        if (it.Type === 'Series') {
          const s = await api.getSeasons(auth.server, auth.token, auth.userId, itemId);
          if (!alive) return;
          setSeasons(s);
          if (!silent) {
            // Les saisons démarrent repliées ; épisodes chargés à l'ouverture.
            setOpenSeasons({});
            setEpisodesBySeason({});
          } else {
            await Promise.all(
              Object.keys(episodesRef.current).map(async (seasonId) => {
                try {
                  const eps = await api.getEpisodes(auth.server, auth.token, auth.userId, it.Id, seasonId);
                  reconcileFromServer(eps);
                  if (alive) setEpisodesBySeason((m) => ({ ...m, [seasonId]: eps }));
                } catch {
                  // Échec silencieux : on garde les épisodes déjà affichés.
                }
              })
            );
          }
        }
        loadedRef.current = true;
        lastOkRef.current = Date.now();
        setStale(false);
      })()
        .catch((e) => {
          if (!alive) return;
          // Serveur injoignable à l'ouverture : la fiche se construit depuis les
          // téléchargements quand c'est possible (repris de Lissen : fetchBook).
          if (!silent && e?.offline) {
            const local = Object.values(downloadsRef.current || {}).filter(
              (d) => d.status === 'done'
            );
            const movie = local.find((d) => d.item?.Id === itemId);
            if (movie) {
              // Film téléchargé : nom, durée, résumé (gardé avec le
              // téléchargement) et lecture du fichier local.
              setItem(movie.item);
              setError(null);
              setStale(true);
              loadedRef.current = true;
              return;
            }
            const episode = local.find((d) => d.item?.SeriesId === itemId);
            if (episode) {
              // Série : on ouvre ses épisodes téléchargés.
              navigation.replace('DownloadFolder', { series: episode.item.SeriesName || 'Série' });
              return;
            }
          }
          if (!silent) setError(e?.message || 'Chargement de la fiche impossible.');
          // Actualisation silencieuse en échec : on le signale (ligne « Hors
          // ligne : contenu non actualisé »), l'affichage reste.
          else setStale(true);
        })
        .finally(() => {
          if (alive && !silent) {
            setLoading(false);
            focusTitle();
          }
        });
      return () => {
        alive = false;
      };
    },
    [auth, itemId, navigation, focusTitle]
  );

  // Retour sur la fiche : rechargée seulement si le dernier chargement réussi
  // date de plus d'une minute (ou a échoué) ; les statuts partagés gardent
  // l'affichage juste entre-temps.
  useFocusEffect(
    useCallback(() => {
      if (!loadedRef.current) return load();
      if (!shouldRefresh(lastOkRef.current, staleRef.current)) return undefined;
      return load({ silent: true });
    }, [load])
  );
  // Retour du réseau : la fiche affichée se remet à jour en silence.
  useBackOnline(() => load({ silent: true }));

  // Marquer vu / non vu et favori : appliqué PARTOUT tout de suite (magasin
  // partagé des statuts), annoncé sans attendre le serveur, annulé s'il refuse.
  async function toggleWatched() {
    const next = !playedNow(item);
    setStatusOverride(item.Id, { Played: next });
    announce(next ? 'Marqué comme vu' : 'Marqué comme non vu');
    try {
      await api.setPlayed(auth.server, auth.token, auth.userId, item.Id, next);
      // Choix explicite accepté par le serveur : une ancienne position locale
      // ne doit plus le contredire.
      forgetLocalProgress(item.Id);
    } catch {
      clearStatusOverride(item.Id, 'Played');
      announce('Échec de la mise à jour');
    }
  }

  async function toggleFavorite() {
    const next = !favoriteNow(item);
    setStatusOverride(item.Id, { IsFavorite: next });
    announce(next ? 'Ajouté aux favoris' : 'Retiré des favoris');
    try {
      await api.setFavorite(auth.server, auth.token, auth.userId, item.Id, next);
    } catch {
      clearStatusOverride(item.Id, 'IsFavorite');
      announce('Échec de la mise à jour');
    }
  }

  // Bascule vu/favori pour un épisode de la liste : même magasin partagé.
  async function toggleEpisode(ep, field) {
    const isPlayed = field === 'Played';
    const key = isPlayed ? 'Played' : 'IsFavorite';
    const next = !(isPlayed ? playedNow(ep) : favoriteNow(ep));
    setStatusOverride(ep.Id, { [key]: next });
    const patch = (v) => {
      if (v !== next) clearStatusOverride(ep.Id, key); // refus du serveur : retour à l'état d'avant
    };
    announce(
      isPlayed
        ? next
          ? `${ep.Name} marqué vu`
          : `${ep.Name} marqué non vu`
        : next
          ? `${ep.Name} ajouté aux favoris`
          : `${ep.Name} retiré des favoris`
    );
    try {
      if (isPlayed) {
        await api.setPlayed(auth.server, auth.token, auth.userId, ep.Id, next);
        forgetLocalProgress(ep.Id); // le choix explicite l'emporte sur la position locale
      } else {
        await api.setFavorite(auth.server, auth.token, auth.userId, ep.Id, next);
      }
    } catch {
      patch(!next);
      announce('Échec de la mise à jour');
    }
  }

  // Déplie / replie une saison ; charge ses épisodes à la première ouverture.
  async function toggleSeason(season) {
    selectionFeedback();
    const willOpen = !openSeasons[season.Id];
    // Une seule saison dépliée à la fois : en ouvrir une replie les autres.
    setOpenSeasons((o) => (willOpen ? { [season.Id]: true } : { ...o, [season.Id]: false }));
    if (!willOpen) {
      announce(`${season.Name} replié`);
      return;
    }
    if (episodesBySeason[season.Id]) {
      announce(
        `${season.Name} déplié, ${episodesBySeason[season.Id].length} épisodes`
      );
      return;
    }
    setLoadingSeasons((l) => ({ ...l, [season.Id]: true }));
    try {
      const eps = await api.getEpisodes(auth.server, auth.token, auth.userId, item.Id, season.Id);
      setEpisodesBySeason((m) => ({ ...m, [season.Id]: eps }));
      announce(`${season.Name} déplié, ${eps.length} épisodes`);
    } catch {
      announce('Échec du chargement des épisodes');
    } finally {
      setLoadingSeasons((l) => ({ ...l, [season.Id]: false }));
    }
  }

  // Les transferts se poursuivent en arrière-plan (file sérielle) : on annonce
  // combien d'épisodes ont RÉELLEMENT été ajoutés à la file (les épisodes déjà
  // téléchargés ou en cours ne sont pas comptés). La progression de chacun est
  // visible dans l'onglet Téléchargements.
  function announceQueued(label, { started, skipped, failed, nospace }) {
    const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
    let msg;
    if (started === 0 && failed === 0) {
      msg = `${label} : tous les épisodes sont déjà téléchargés ou en cours`;
    } else {
      msg = `${label} : ${plural(started, 'épisode')} ajouté${started > 1 ? 's' : ''} à la file`;
      if (skipped > 0) msg += `, ${skipped} déjà téléchargé${skipped > 1 ? 's' : ''} ou en cours`;
    }
    if (nospace) {
      // Arrêt sur manque de place : les épisodes restants ne sont pas lancés.
      msg += `. Espace de stockage insuffisant : ${plural(failed, 'épisode')} non lancé${failed > 1 ? 's' : ''}`;
    } else if (failed > 0) {
      msg += `, ${plural(failed, 'échec')}`;
    }
    announce(msg);
  }

  async function downloadSeason(season) {
    announce(`Préparation du téléchargement de ${season.Name}…`);
    let eps = episodesBySeason[season.Id];
    if (!eps) {
      try {
        eps = await api.getEpisodes(auth.server, auth.token, auth.userId, item.Id, season.Id);
        setEpisodesBySeason((m) => ({ ...m, [season.Id]: eps }));
      } catch {
        announce('Échec du chargement de la saison');
        return;
      }
    }
    const r = await downloadMany(eps);
    announceQueued(season.Name, r);
  }

  async function downloadSeries() {
    announce('Préparation du téléchargement de la série entière…');
    const sum = { started: 0, skipped: 0, failed: 0, nospace: false };
    for (const s of seasons) {
      if (sum.nospace) break; // plus de place : saisons suivantes non lancées
      try {
        const eps = await api.getEpisodes(auth.server, auth.token, auth.userId, item.Id, s.Id);
        const r = await downloadMany(eps);
        sum.started += r.started;
        sum.skipped += r.skipped;
        sum.failed += r.failed;
        sum.nospace = sum.nospace || !!r.nospace;
      } catch {
        announce(`${s.Name} n'a pas pu être lue`);
      }
    }
    announceQueued('Série entière', sum);
  }

  // Suppression groupée (saison, série) après confirmation, comme pour un
  // épisode. `focusKey` : bouton qui reçoit le focus TalkBack ensuite (il
  // change de libellé sur place, ou c'est le titre s'il a disparu).
  function confirmRemoveMany(label, ids, focusKey) {
    const n = ids.length;
    const eps = `${n} épisode${n > 1 ? 's' : ''}`;
    Alert.alert('Supprimer les téléchargements', `Supprimer ${label} (${eps}) du stockage local ?`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: async () => {
          for (const id of ids) await removeDownload(id);
          announce(`${label} : ${eps} supprimé${n > 1 ? 's' : ''} du stockage`);
          focusCard(focusKey);
        },
      },
    ]);
  }

  // Bouton(s) de téléchargement de la série et des saisons : voir
  // GroupDownloadButtons (progression en direct, état réel du téléphone).
  function seriesDownloadButtons() {
    return (
      <GroupDownloadButtons
        kind="series"
        name={item.Name}
        seriesId={item.Id}
        total={item?.RecursiveItemCount || 0}
        mainRef={refFor('series-dl')}
        onDownload={downloadSeries}
        onRemove={(ids) => confirmRemoveMany(item.Name, ids, 'series-dl')}
      />
    );
  }

  function seasonDownloadButtons(season, eps, loadingEps) {
    const key = `season-dl:${season.Id}`;
    return (
      <GroupDownloadButtons
        kind="season"
        name={season.Name}
        epIds={eps.map((e) => e.Id)}
        total={eps.length}
        loading={loadingEps}
        small
        mainRef={refFor(key)}
        onDownload={() => downloadSeason(season)}
        onRemove={(ids) => confirmRemoveMany(season.Name, ids, key)}
      />
    );
  }

  // Une carte d'épisode (badge de téléchargement en direct géré par la carte
  // elle-même via `trackDownload` + actions TalkBack).
  function renderEpisode(ep) {
    const epActions = [
      {
        name: playedNow(ep) ? 'Marquer comme non vu' : 'Marquer comme vu',
        onPress: () => toggleEpisode(ep, 'Played'),
      },
      {
        name: favoriteNow(ep) ? 'Retirer des favoris' : 'Ajouter aux favoris',
        onPress: () => toggleEpisode(ep, 'Favorite'),
      },
    ];
    // Téléchargement à 3 états, mêmes règles que l'accueil : Télécharger,
    // Annuler le téléchargement, ou Supprimer l'épisode téléchargé.
    const dlAction = downloadActionFor(ep);
    if (dlAction) epActions.push(dlAction);
    return (
      <View key={ep.Id}>
        <MediaCard
          ref={refFor(ep.Id)}
          item={ep}
          subtitleOverride={`Épisode ${ep.IndexNumber ?? '?'}`}
          trackDownload
          onPress={() => {
            markOpened(ep.Id);
            navigation.navigate('Player', { itemId: ep.Id });
          }}
          actions={epActions}
        />
        <EpisodeDownloadButton
          ep={ep}
          downloaded={isDownloaded(ep.Id)}
          onDownload={startDownload}
          onRemove={confirmDeleteDownload}
        />
      </View>
    );
  }

  // Erreur : message annoncé (ErrorView) + « Réessayer », jamais de spinner infini.
  if (error && !loading) {
    return <ErrorView message={error} onRetry={() => load()} />;
  }

  if (loading || !item) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loadingText} accessibilityLiveRegion="polite">
          Chargement de la fiche…
        </Text>
      </View>
    );
  }

  // Titres similaires : film → lecture, série → sa fiche (empilée, retour
  // à celle-ci).
  function openSimilar(s) {
    markOpened(`sim:${s.Id}`);
    if (s.Type === 'Movie' || s.Type === 'Episode') navigation.navigate('Player', { itemId: s.Id });
    else navigation.push('Detail', { itemId: s.Id, title: s.Name });
  }
  const similarSection = similar.length ? (
    <>
      <Text style={styles.subHeader} accessibilityRole="header">
        Titres similaires
      </Text>
      {similar.map((s) => (
        <MediaCard
          key={`sim:${s.Id}`}
          ref={refFor(`sim:${s.Id}`)}
          item={s}
          onPress={() => openSimilar(s)}
          hint={hintFor(s)}
          trackDownload
          actions={actionsFor(s)}
        />
      ))}
    </>
  ) : null;

  // Film : bouton lecture + téléchargement directs.
  if (item.Type === 'Movie') {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <Text ref={titleRef} accessible={true} style={styles.title} accessibilityRole="header">{item.Name}</Text>
        <Text style={styles.meta}>{formatDuration(item.RunTimeTicks)}</Text>
        <InfoHead item={item} />
        {item.Overview ? <Text style={styles.overview}>{item.Overview}</Text> : null}
        <Pressable
          style={({ pressed }) => [styles.playBtn, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            navigation.navigate('Player', { itemId: item.Id });
          }}
          android_ripple={ui.rippleDark}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Lire ${item.Name}`}
        >
          <Text style={styles.playBtnText} accessible={false}>▶  Lire</Text>
        </Pressable>
        <MovieDownloadButton
          itemId={item.Id}
          downloaded={isDownloaded(item.Id)}
          onDownload={() => startDownload(item)}
          onRemove={() => confirmDeleteDownload(item)}
        />
        <StaleBanner visible={stale} />
        <StatusButtons
          played={playedNow(item)}
          favorite={favoriteNow(item)}
          onToggleWatched={toggleWatched}
          onToggleFavorite={toggleFavorite}
        />
        <InfoDetails item={item} />
        <AdminItemTools item={item} onChanged={() => load({ silent: true })} />
        {similarSection}
      </ScrollView>
    );
  }

  // Série : sélecteur de saison + liste d'épisodes + téléchargements groupés.
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text ref={titleRef} accessible={true} style={styles.title} accessibilityRole="header">{item.Name}</Text>
      <InfoHead item={item} />
      {item.Overview ? <Text style={styles.overview}>{item.Overview}</Text> : null}

      {seriesDownloadButtons()}
      <StaleBanner visible={stale} />
      <StatusButtons
        played={playedNow(item)}
        favorite={favoriteNow(item)}
        onToggleWatched={toggleWatched}
        onToggleFavorite={toggleFavorite}
      />
      <InfoDetails item={item} />
      <AdminItemTools item={item} onChanged={() => load({ silent: true })} />

      <Text style={styles.subHeader} accessibilityRole="header">Saisons</Text>
      {seasons.map((s) => {
        const expanded = !!openSeasons[s.Id];
        const eps = episodesBySeason[s.Id] || [];
        const loadingEps = !!loadingSeasons[s.Id];
        return (
          <View key={s.Id}>
            <Pressable
              style={({ pressed }) => [styles.season, expanded && styles.seasonOpen, pressed && ui.pressed]}
              onPress={() => toggleSeason(s)}
              android_ripple={ui.ripple}
              hitSlop={ui.hitSlop}
              accessible={true}
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              accessibilityLabel={s.Name}
              accessibilityHint={expanded ? 'Toucher pour replier' : 'Toucher pour afficher les épisodes'}
            >
              <Text style={styles.seasonText} accessible={false}>{s.Name}</Text>
              <Text style={styles.chevron} accessible={false}>{expanded ? '▾' : '▸'}</Text>
            </Pressable>
            {expanded ? (
              <View style={styles.seasonBody}>
                {seasonDownloadButtons(s, eps, loadingEps)}
                {loadingEps ? (
                  <View style={styles.epsLoading}>
                    <ActivityIndicator color={colors.accent} />
                    <Text style={styles.loadingText} accessibilityLiveRegion="polite">
                      Chargement des épisodes…
                    </Text>
                  </View>
                ) : (
                  eps.map(renderEpisode)
                )}
              </View>
            ) : null}
          </View>
        );
      })}
      {similarSection}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  loadingText: { color: colors.textDim, marginTop: spacing.sm, fontSize: 15 },
  epsLoading: { alignItems: 'center', marginVertical: spacing.md },
  title: { color: colors.text, fontSize: 28, fontWeight: '800', marginBottom: spacing.xs },
  meta: { color: colors.textDim, fontSize: 15, marginBottom: spacing.md },
  info: { color: colors.textDim, fontSize: 15, lineHeight: 21, marginBottom: spacing.sm },
  infoBlock: { marginTop: spacing.md },
  overview: { color: colors.textDim, fontSize: 15, lineHeight: 22, marginBottom: spacing.lg },
  subHeader: { color: colors.text, fontSize: 20, fontWeight: '700', marginTop: spacing.lg, marginBottom: spacing.sm },
  playBtn: {
    backgroundColor: colors.accent,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    marginTop: spacing.md,
    minHeight: 52,
    justifyContent: 'center',
  },
  playBtnText: { color: colors.bg, fontSize: 18, fontWeight: '700' },
  dlBtn: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  dlBtnSmall: { padding: spacing.sm, minHeight: 48, marginTop: 2, justifyContent: 'center' },
  dlBtnText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  dlBtnTextSmall: { fontSize: 14 },
  dlBtnBusy: { overflow: 'hidden' },
  // Remplissage du bouton pendant un téléchargement (sous le texte).
  dlFill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: colors.accent, opacity: 0.3 },
  dlFillUnknown: { opacity: 0.15 },
  // Accordéon de saison (même logique que l'onglet Téléchargements).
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
  seasonText: { color: colors.text, fontSize: 17, fontWeight: '700', flexShrink: 1 },
  chevron: { color: colors.accent, fontSize: 20, fontWeight: '700', marginLeft: spacing.sm },
  seasonBody: { paddingLeft: spacing.sm, marginTop: spacing.xs, marginBottom: spacing.sm },
  statusRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  statusBtn: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
  },
  statusBtnActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  statusText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  statusTextActive: { color: colors.bg },
});
