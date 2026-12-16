import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as Network from 'expo-network';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { useDownloads } from '../context/DownloadContext';
import * as api from '../api/jellyfin';
import { announce } from '../utils/announce';
import {
  runNewEpisodesCheck,
  summarize,
  foregroundCheckDue,
  lastRunOf,
  getPendingDownloads,
  removePendingDownloads,
  onNewEpisodesCheckRequested,
} from '../utils/newEpisodes';
import { syncNewEpisodesTask } from '../background/newEpisodesTask';

const START_DELAY_MS = 6000; // laisse l'accueil se charger d'abord
const MAX_AUTO_PER_RUN = 20; // téléchargements automatiques lancés par passage

/**
 * Nouveaux épisodes, app ouverte (aucun affichage) :
 *  - vérification au lancement, au retour dans l'app (au plus toutes les
 *    30 min) et à la fin d'une actualisation des médiathèques ;
 *  - annonce TalkBack du résumé ;
 *  - téléchargement automatique (séries favorites) en Wi-Fi ;
 *  - tâche de fond inscrite ou retirée selon les réglages.
 */
export default function NewEpisodesWatcher() {
  const { auth } = useAuth();
  const { settings, ready } = useSettings();
  const { downloadItem } = useDownloads();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const downloadRef = useRef(downloadItem);
  downloadRef.current = downloadItem;
  const authRef = useRef(auth);
  authRef.current = auth;

  // Tâche de fond : utile pour la notification et pour noter les épisodes à
  // télécharger pendant que l'app est fermée.
  const wantsTask = !!(settings.notifyNewEpisodes || settings.autoDownloadNewEpisodes);
  useEffect(() => {
    if (!ready) return;
    syncNewEpisodesTask(wantsTask);
  }, [ready, wantsTask]);

  const accountKey = auth ? `${auth.server}|${auth.userId}` : null;
  useEffect(() => {
    if (!ready || !accountKey) return undefined;
    let alive = true;

    async function startPendingDownloads() {
      const a = authRef.current;
      if (!a || !settingsRef.current.autoDownloadNewEpisodes) return;
      const ids = (await getPendingDownloads(a)).slice(0, MAX_AUTO_PER_RUN);
      if (!ids.length) return;
      const net = await Network.getNetworkStateAsync().catch(() => null);
      if (net?.type !== Network.NetworkStateType.WIFI) {
        console.log(`[nouveaux épisodes] ${ids.length} à télécharger : en attente du Wi-Fi`);
        return;
      }
      const done = [];
      let started = 0;
      for (const id of ids) {
        if (!alive) break;
        try {
          const item = await api.getItem(a.server, a.token, a.userId, id);
          const r = await downloadRef.current(item, { quiet: true });
          if (r === 'nospace') {
            announce("Plus assez d'espace pour télécharger les nouveaux épisodes");
            break;
          }
          if (r === 'started') started += 1;
          done.push(id);
        } catch (e) {
          // Épisode supprimé du serveur : inutile de réessayer.
          if (/\b404\b/.test(e?.message || '')) done.push(id);
          console.warn('[nouveaux épisodes] téléchargement auto impossible', id, e?.message);
        }
      }
      await removePendingDownloads(a, done);
      if (started > 0) {
        announce(
          `${started} nouvel${started > 1 ? 's' : ''} épisode${started > 1 ? 's' : ''} en téléchargement`
        );
      }
    }

    async function check({ force = false } = {}) {
      const a = authRef.current;
      if (!a) return;
      try {
        if (!force && !foregroundCheckDue(await lastRunOf(a))) {
          await startPendingDownloads();
          return;
        }
        const { first, fresh } = await runNewEpisodesCheck({
          account: a,
          settings: settingsRef.current,
        });
        if (!alive) return;
        if (fresh.length && (force || settingsRef.current.announceNewEpisodes)) {
          announce(summarize(fresh));
        } else if (force) {
          // Vérification demandée (Réglages, fin d'actualisation) : on répond.
          announce(first ? 'Vérification faite : les prochains ajouts seront annoncés' : 'Aucun nouvel épisode');
        }
        await startPendingDownloads();
      } catch (e) {
        console.warn('[nouveaux épisodes] vérification impossible', e?.message);
        if (force) announce('Vérification des nouveaux épisodes impossible');
      }
    }

    const t = setTimeout(() => check(), START_DELAY_MS);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    const offRequest = onNewEpisodesCheckRequested(() => check({ force: true }));
    return () => {
      alive = false;
      clearTimeout(t);
      sub.remove();
      offRequest();
    };
  }, [ready, accountKey]);

  return null;
}
