import { Alert } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import * as api from '../api/jellyfin';
import { forgetLocalProgress, saveLocalProgress } from '../utils/localProgress';
import { statusOf, setStatusOverride, clearStatusOverride } from '../utils/statusStore';
import { useStatusVersion } from './useItemStatus';
import { announce } from '../utils/announce';

/**
 * Actions communes proposées pour un élément média (menu d'actions ouvert par
 * appui long). Centralisé ici pour que l'accueil, les bibliothèques et les
 * listes d'épisodes offrent exactement les mêmes possibilités.
 *
 * L'état de téléchargement (téléchargé / en cours / absent) vient du contexte
 * principal des téléchargements, qui ne change qu'au début ou à la fin d'une
 * tâche : l'écran qui utilise ce hook ne se re-rend PAS à chaque progression.
 * Le badge « Téléchargement N % » est affiché par MediaCard (`trackDownload`).
 *
 * Les `name` sont les libellés lus par TalkBack dans le menu d'actions.
 *
 * @param onChanged rappelé après une modification CÔTÉ SERVEUR (vu, favori…),
 *   pour rafraîchir la liste.
 */
export function useItemActions(onChanged) {
  const { auth } = useAuth();
  const { downloadItem, isDownloaded, isActive, removeDownload, cancelDownload } = useDownloads();
  const navigation = useNavigation();

  const isPlayable = (item) => item.Type === 'Movie' || item.Type === 'Episode';

  function hintFor(item) {
    return isPlayable(item) ? 'Toucher deux fois pour lancer la lecture' : undefined;
  }

  function labelFor(item, verb) {
    if (item.Type === 'Movie') return `${verb} le film`;
    if (item.Type === 'Episode') return `${verb} l'épisode`;
    return `${verb} cet élément`;
  }

  // Statut effectif partagé (changement fait à la main n'importe où, serveur,
  // position locale) : l'action proposée correspond toujours à ce qui est lu.
  // L'écran qui utilise ce hook se re-rend quand un statut change ailleurs,
  // pour que les libellés d'actions suivent.
  useStatusVersion();
  const playedNow = (item) => statusOf(item).played;
  const favoriteNow = (item) => statusOf(item).favorite;

  // Favori : appliqué PARTOUT tout de suite (magasin partagé), annulé si le
  // serveur refuse.
  async function toggleFavorite(item) {
    const next = !favoriteNow(item);
    setStatusOverride(item.Id, { IsFavorite: next });
    announce(
      next ? `${item.Name} ajouté aux favoris` : `${item.Name} retiré des favoris`
    );
    try {
      await api.setFavorite(auth.server, auth.token, auth.userId, item.Id, next);
      onChanged?.();
    } catch {
      clearStatusOverride(item.Id, 'IsFavorite');
      announce('Échec de la mise à jour');
    }
  }

  async function togglePlayed(item) {
    const next = !playedNow(item);
    setStatusOverride(item.Id, { Played: next });
    announce(
      next ? `${item.Name} marqué comme vu` : `${item.Name} marqué comme non vu`
    );
    try {
      await api.setPlayed(auth.server, auth.token, auth.userId, item.Id, next);
      // Choix explicite accepté : une ancienne position locale ne le contredit plus.
      await forgetLocalProgress(item.Id);
      onChanged?.();
    } catch (e) {
      if (!e?.offline) {
        clearStatusOverride(item.Id, 'Played');
        announce('Échec de la mise à jour');
        return;
      }
      // Hors ligne : gardé sur le téléphone, envoyé au serveur au retour du
      // réseau (flushPendingProgress). Le statut affiché change tout de suite.
      await saveLocalProgress(item.Id, 0, { played: next, unplayed: !next, pending: true, auth });
      announce(
        'Hors ligne : enregistré sur le téléphone, envoyé au serveur au retour du réseau'
      );
      onChanged?.();
    }
  }

  /** Action « Marquer comme vu / non vu » seule (onglet Téléchargements). */
  function playedActionFor(item) {
    return {
      name: playedNow(item) ? 'Marquer comme non vu' : 'Marquer comme vu',
      onPress: () => togglePlayed(item),
    };
  }

  function confirmDeleteDownload(item) {
    Alert.alert('Supprimer le téléchargement', `Supprimer « ${item.Name} » du stockage local ?`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: async () => {
          await removeDownload(item.Id);
          announce(`${item.Name} supprimé du stockage`);
        },
      },
    ]);
  }

  // Lance le téléchargement. downloadItem rend la main dès que la tâche native
  // DÉMARRE : la fin réelle (« terminé ») et l'échec sont annoncés par
  // DownloadContext. On n'annonce donc ici que le lancement.
  async function startDownload(item) {
    try {
      const r = await downloadItem(item);
      if (r === 'nospace') return; // manque de place : déjà annoncé (tailles comprises)
      announce(
        r === 'skipped'
          ? `${item.Name} est déjà téléchargé ou en cours`
          : `Téléchargement de ${item.Name} lancé`
      );
    } catch {
      announce(`Échec du téléchargement de ${item.Name}`);
    }
  }

  async function stopDownload(item) {
    await cancelDownload(item.Id);
    announce(`Téléchargement de ${item.Name} annulé`);
  }

  /**
   * Action de téléchargement à 3 états d'un film ou d'un épisode : Supprimer
   * (téléchargé), Annuler (en cours), Télécharger (absent) ; null sinon.
   * Partagée par actionsFor et par la fiche série (mêmes règles partout).
   */
  function downloadActionFor(item) {
    if (!isPlayable(item)) return null;
    if (isDownloaded(item.Id)) {
      return {
        name: labelFor(item, 'Supprimer') + ' téléchargé',
        onPress: () => confirmDeleteDownload(item),
      };
    }
    if (isActive(item.Id)) {
      return { name: 'Annuler le téléchargement', onPress: () => stopDownload(item) };
    }
    return { name: labelFor(item, 'Télécharger'), onPress: () => startDownload(item) };
  }

  /**
   * @param extra actions spécifiques à l'écran, ajoutées en tête.
   */
  function actionsFor(item, extra = []) {
    const acts = [...extra];

    const dl = downloadActionFor(item);
    if (dl) acts.push(dl);

    acts.push({
      name: favoriteNow(item) ? 'Retirer des favoris' : 'Ajouter aux favoris',
      onPress: () => toggleFavorite(item),
    });

    acts.push(playedActionFor(item));

    // Remonter à la fiche : la série pour un épisode, le film lui-même sinon.
    if (item.Type === 'Episode' && item.SeriesId) {
      acts.push({
        name: `Ouvrir la série ${item.SeriesName || ''}`.trim(),
        onPress: () =>
          navigation.navigate('Detail', { itemId: item.SeriesId, title: item.SeriesName }),
      });
    } else if (item.Type === 'Movie') {
      acts.push({
        name: 'Voir la fiche du film',
        onPress: () => navigation.navigate('Detail', { itemId: item.Id, title: item.Name }),
      });
    }

    return acts;
  }

  // `startDownload` est aussi exposé pour les boutons hors menu (fiche détail) :
  // même annonce de lancement, même annonce d'échec.
  return { actionsFor, hintFor, startDownload, downloadActionFor, playedActionFor, confirmDeleteDownload };
}
