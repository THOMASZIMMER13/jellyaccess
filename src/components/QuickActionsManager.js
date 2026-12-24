import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as QuickActions from 'expo-quick-actions';
import { useAuth } from '../context/AuthContext';
import * as api from '../api/jellyfin';

// Raccourcis de l'icône (appui long sur JellyAccess dans le lanceur) :
//  - « Reprendre … » : relance le dernier épisode ou film commencé ;
//  - « Nouveaux épisodes » (accueil), « Recherche vocale », « Téléchargements ».
// La liste est mise à jour au lancement et à chaque retour dans l'app.

function resumeTitle(it) {
  if (it.Type === 'Episode' && it.SeriesName) {
    const season = it.ParentIndexNumber != null ? ` saison ${it.ParentIndexNumber}` : '';
    const ep = it.IndexNumber != null ? ` épisode ${it.IndexNumber}` : '';
    return `Reprendre ${it.SeriesName}${season}${ep}`;
  }
  return `Reprendre ${it.Name}`;
}

function go(navigationRef, action) {
  if (!navigationRef.isReady()) return false;
  const p = action?.params || {};
  console.log('[raccourci]', action?.id);
  switch (action?.id) {
    case 'resume':
      if (p.itemId) navigationRef.navigate('Accueil', { screen: 'Player', params: { itemId: p.itemId } });
      return true;
    case 'new':
      navigationRef.navigate('Accueil', { screen: 'HomeMain' });
      return true;
    case 'voice':
      navigationRef.navigate('Recherche', { screen: 'SearchMain', params: { voice: Date.now() } });
      return true;
    case 'downloads':
      navigationRef.navigate('Téléchargements', { screen: 'DownloadsMain' });
      return true;
    default:
      return false;
  }
}

export default function QuickActionsManager({ navigationRef }) {
  const { auth } = useAuth();
  const authRef = useRef(auth);
  authRef.current = auth;

  // Raccourci qui a ouvert l'app : traité une fois la navigation prête.
  useEffect(() => {
    const initial = QuickActions.initial;
    if (!initial) return undefined;
    let tries = 0;
    const t = setInterval(() => {
      tries += 1;
      if (go(navigationRef, initial) || tries > 20) clearInterval(t);
    }, 500);
    return () => clearInterval(t);
  }, [navigationRef]);

  // Raccourci choisi pendant que l'app tourne.
  useEffect(() => {
    const sub = QuickActions.addListener((action) => go(navigationRef, action));
    return () => sub.remove();
  }, [navigationRef]);

  // Liste des raccourcis (« Reprendre » d'après le serveur).
  const accountKey = auth ? `${auth.server}|${auth.userId}` : null;
  useEffect(() => {
    if (!accountKey) {
      QuickActions.setItems([]).catch(() => {});
      return undefined;
    }
    let alive = true;
    async function refresh() {
      const a = authRef.current;
      if (!a) return;
      const items = [];
      try {
        const resume = await api.getResume(a.server, a.token, a.userId);
        const first = resume.find((it) => it.Type === 'Episode' || it.Type === 'Movie');
        if (first) items.push({ id: 'resume', title: resumeTitle(first), params: { itemId: first.Id } });
      } catch {
        // Hors ligne : pas de « Reprendre », les autres raccourcis restent.
      }
      items.push({ id: 'new', title: 'Nouveaux épisodes' });
      items.push({ id: 'voice', title: 'Recherche vocale' });
      items.push({ id: 'downloads', title: 'Téléchargements' });
      if (alive) {
        QuickActions.setItems(items).catch((e) =>
          console.warn('[raccourci] mise à jour impossible', e?.message)
        );
      }
    }
    refresh();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active' || st === 'background') refresh();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, [accountKey]);

  return null;
}
