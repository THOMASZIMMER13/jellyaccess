import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as Network from 'expo-network';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { useDownloads } from '../context/DownloadContext';
import * as api from '../api/jellyfin';
import { announce } from '../utils/announce';
import { statusOf } from '../utils/statusStore';
import {
  planSmartDownloads,
  readManaged,
  writeManaged,
  followedSeriesIds,
  onSmartDownloadsRunRequested,
  MIN_INTERVAL_MS,
} from '../utils/smartDownloads';

const START_DELAY_MS = 15000; // après l'accueil et la vérification des nouveaux épisodes

/**
 * Téléchargements intelligents, app ouverte et en Wi-Fi (aucun affichage) :
 * au lancement, au retour dans l'app (au plus toutes les 30 min) et à la
 * sortie du lecteur. Voir utils/smartDownloads.
 */
export default function SmartDownloadsWatcher() {
  const { auth } = useAuth();
  const { settings, ready } = useSettings();
  const dl = useDownloads();
  const dlRef = useRef(dl);
  dlRef.current = dl;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const authRef = useRef(auth);
  authRef.current = auth;
  const runningRef = useRef(false);

  const enabled = !!settings.smartDownloads;
  const accountKey = auth ? `${auth.server}|${auth.userId}` : null;

  useEffect(() => {
    if (!ready || !accountKey || !enabled) return undefined;
    let alive = true;

    async function run({ force = false } = {}) {
      const a = authRef.current;
      const s = settingsRef.current;
      if (!a || !s.smartDownloads || runningRef.current) return;
      runningRef.current = true;
      try {
        const state = await readManaged(a);
        if (!force && Date.now() - state.lastRun < MIN_INTERVAL_MS) return;
        const net = await Network.getNetworkStateAsync().catch(() => null);
        if (net?.type !== Network.NetworkStateType.WIFI) {
          console.log('[téléchargements intelligents] en attente du Wi-Fi');
          return;
        }
        const count = Math.min(5, Math.max(1, s.smartDownloadsCount || 2));
        const seriesIds = await followedSeriesIds(a, s.smartDownloadsScope || 'inprogress');
        const seriesEpisodes = [];
        const byId = new Map();
        for (const id of seriesIds) {
          if (!alive) return;
          try {
            const eps = await api.getSeriesEpisodes(a.server, a.token, a.userId, id);
            eps.forEach((e) => byId.set(e.Id, e));
            seriesEpisodes.push(eps);
          } catch (e) {
            console.warn('[téléchargements intelligents] épisodes indisponibles', id, e?.message);
          }
        }
        const d = dlRef.current;
        const plan = planSmartDownloads({
          seriesEpisodes,
          count,
          isDownloaded: d.isDownloaded,
          isActive: d.isActive,
          managed: state.ids,
          played: (id) => {
            const it = byId.get(id) || d.downloads[id]?.item;
            return !!it && statusOf(it).played;
          },
        });

        // Nettoyage d'abord (place libérée), puis les nouveaux téléchargements.
        for (const id of plan.toDelete) await d.removeDownload(id);
        let started = 0;
        const managed = new Set(state.ids.filter((id) => !plan.toDelete.includes(id)));
        for (const e of plan.toDownload) {
          if (!alive) break;
          try {
            const r = await dlRef.current.downloadItem(e, { quiet: true });
            if (r === 'nospace') {
              announce("Téléchargements intelligents : plus assez d'espace");
              break;
            }
            if (r === 'started') {
              started += 1;
              managed.add(e.Id);
            }
          } catch (err) {
            console.warn('[téléchargements intelligents] lancement impossible', e.Id, err?.message);
          }
        }
        await writeManaged(a, { ids: [...managed], lastRun: Date.now() });
        console.log(
          `[téléchargements intelligents] ${seriesIds.length} série(s), ${started} lancé(s), ${plan.toDelete.length} effacé(s)`
        );
        if (started || plan.toDelete.length) {
          const parts = [];
          if (started) parts.push(`${started} épisode${started > 1 ? 's' : ''} en téléchargement`);
          if (plan.toDelete.length) {
            parts.push(`${plan.toDelete.length} épisode${plan.toDelete.length > 1 ? 's' : ''} vu${plan.toDelete.length > 1 ? 's' : ''} effacé${plan.toDelete.length > 1 ? 's' : ''}`);
          }
          announce(`Téléchargements intelligents : ${parts.join(', ')}`);
        }
      } catch (e) {
        console.warn('[téléchargements intelligents] passage impossible', e?.message);
      } finally {
        runningRef.current = false;
      }
    }

    const t = setTimeout(() => run(), START_DELAY_MS);
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') run();
    });
    const off = onSmartDownloadsRunRequested(() => run({ force: true }));
    return () => {
      alive = false;
      clearTimeout(t);
      sub.remove();
      off();
    };
  }, [ready, accountKey, enabled]);

  return null;
}
