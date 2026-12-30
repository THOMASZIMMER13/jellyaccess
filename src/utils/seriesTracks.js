/**
 * Piste audio et sous-titres choisis À LA MAIN dans le lecteur, gardés pour
 * toute la série : l'épisode suivant (enchaîné ou ouvert plus tard) les reprend.
 *
 * On retient la LANGUE et le NOM de la piste, jamais son numéro : d'un épisode
 * à l'autre, la même piste n'est pas toujours au même rang. Si l'épisode n'a
 * rien dans cette langue, le choix habituel de l'app s'applique.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isAudioDescription } from '../api/jellyfin';
import { sameLanguage } from './mediaUtils';

const KEY = 'jellyaccess.seriesTracks';
const MAX_SERIES = 200; // les séries les plus anciennement réglées sont oubliées

const seriesKey = (auth, seriesId) => `${auth.server}|${auth.userId}|${seriesId}`;

let cache = null; // { [clé]: { audio?, subtitle? } }, dans l'ordre des choix
let loading = null;

function load() {
  if (cache) return Promise.resolve(cache);
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => (raw ? JSON.parse(raw) : {}))
    .catch((e) => {
      console.warn('[pistes] lecture impossible', e?.message);
      return {};
    })
    .then((v) => {
      cache = v && typeof v === 'object' ? v : {};
      return cache;
    });
  return loading;
}

/** Ce qui identifie une piste : flux du serveur, ou piste du lecteur. */
export function describeTrack(track) {
  return {
    language: track?.Language || track?.language || null,
    title: track?.DisplayTitle || track?.label || track?.Title || null,
  };
}

/**
 * Retient un choix fait à la main. `kind` : 'audio' ou 'subtitle' ; `track` :
 * la piste, ou null pour « aucun sous-titre ».
 */
export async function rememberTrack(auth, seriesId, kind, track) {
  if (!auth || !seriesId) return;
  const all = await load();
  const key = seriesKey(auth, seriesId);
  const entry = { ...all[key], [kind]: track ? describeTrack(track) : { off: true } };
  delete all[key]; // remise en fin de liste : la plus récente
  all[key] = entry;
  for (const old of Object.keys(all).slice(0, -MAX_SERIES)) delete all[old];
  await AsyncStorage.setItem(KEY, JSON.stringify(all)).catch((e) =>
    console.warn('[pistes] enregistrement impossible', e?.message)
  );
}

/** Choix retenus pour une série : { audio?, subtitle? }, ou null. */
export async function rememberedTracks(auth, seriesId) {
  if (!auth || !seriesId) return null;
  return (await load())[seriesKey(auth, seriesId)] || null;
}

const same = (a, b) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

const isForced = (name) => /forc[eé]/i.test(name || '');

/**
 * Flux le plus proche d'une piste retenue, dans la MÊME langue : même nom
 * d'abord ; sinon même genre (audiodescription ou non, forcés ou non). Sans
 * langue connue, seul le nom exact compte. null si rien ne convient.
 */
function findStream(streams, wanted) {
  let best = null;
  let bestScore = 0;
  for (const s of streams) {
    const name = `${s.DisplayTitle || ''} ${s.Title || ''}`;
    const named = same(s.DisplayTitle, wanted.title) || same(s.Title, wanted.title);
    if (wanted.language && s.Language ? !sameLanguage(s.Language, wanted.language) : !named) continue;
    const score =
      1 +
      (named ? 4 : 0) +
      (isAudioDescription(name) === isAudioDescription(wanted.title) ? 2 : 0) +
      ((s.IsForced || isForced(name)) === isForced(wanted.title) ? 1 : 0);
    if (score > bestScore) {
      best = s;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Applique les choix retenus au choix automatique de l'app.
 * @param streams MediaStreams de l'épisode
 * @param choice  { audio, subtitle } de pickStreams
 */
export function applyRemembered(streams, choice, remembered) {
  if (!remembered) return choice;
  const all = streams || [];
  const next = { ...choice };
  if (remembered.audio) {
    const s = findStream(all.filter((x) => x.Type === 'Audio'), remembered.audio);
    if (s) next.audio = s.Index;
  }
  if (remembered.subtitle?.off) next.subtitle = -1;
  else if (remembered.subtitle) {
    const s = findStream(
      all.filter((x) => x.Type === 'Subtitle' && x.IsTextSubtitleStream !== false),
      remembered.subtitle
    );
    if (s) next.subtitle = s.Index;
  }
  return next;
}
