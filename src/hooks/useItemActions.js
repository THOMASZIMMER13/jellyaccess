import { Alert, AccessibilityInfo } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import * as api from '../api/jellyfin';

/**
 * Actions communes proposées pour un élément média (menu d'actions TalkBack /
 * appui long). Centralisé ici pour que l'accueil, les bibliothèques et les
 * listes d'épisodes offrent exactement les mêmes possibilités.
 *
 * L'état de téléchargement (téléchargé / en cours / absent) est lu en direct
 * dans DownloadContext : les actions et le badge suivent ses changements sans
 * rechargement manuel de l'écran.
 *
 * ⚠️ Les `name` sont en français : VoiceOver annonce le `name` et ignore le
 * `label` sur la nouvelle architecture iOS (react-native#53496).
 *
 * @param onChanged rappelé après une modification CÔTÉ SERVEUR (vu, favori…),
 *   pour rafraîchir la liste.
 */
export function useItemActions(onChanged) {
  const { auth } = useAuth();
  const { downloadItem, isDownloaded, removeDownload, cancelDownload, active } = useDownloads();
  const navigation = useNavigation();

  const isPlayable = (item) => item.Type === 'Movie' || item.Type === 'Episode';

  // Téléchargement en cours (progression connue ou indéterminée).
  const isDownloading = (item) => active?.[item.Id] !== undefined;

  function hintFor(item) {
    return isPlayable(item) ? 'Toucher deux fois pour lancer la lecture' : undefined;
  }

  function labelFor(item, verb) {
    if (item.Type === 'Movie') return `${verb} le film`;
    if (item.Type === 'Episode') return `${verb} l'épisode`;
    return `${verb} cet élément`;
  }

  /**
   * Badge d'état de téléchargement pour MediaCard (affiché ET ajouté au libellé
   * lu par le lecteur d'écran). undefined si l'élément n'est pas concerné.
   */
  function downloadBadgeFor(item) {
    if (!isPlayable(item)) return undefined;
    if (isDownloaded(item.Id)) return '✓ Téléchargé';
    if (isDownloading(item)) {
      const p = active[item.Id];
      return p >= 0 ? `Téléchargement ${Math.round(p * 100)} %` : 'Téléchargement en cours';
    }
    return undefined;
  }

  async function toggleFavorite(item) {
    const next = !item.UserData?.IsFavorite;
    AccessibilityInfo.announceForAccessibility(
      next ? `${item.Name} ajouté aux favoris` : `${item.Name} retiré des favoris`
    );
    try {
      await api.setFavorite(auth.server, auth.token, auth.userId, item.Id, next);
      onChanged?.();
    } catch {
      AccessibilityInfo.announceForAccessibility('Échec de la mise à jour');
    }
  }

  async function togglePlayed(item) {
    const next = !item.UserData?.Played;
    AccessibilityInfo.announceForAccessibility(
      next ? `${item.Name} marqué comme vu` : `${item.Name} marqué comme non vu`
    );
    try {
      await api.setPlayed(auth.server, auth.token, auth.userId, item.Id, next);
      onChanged?.();
    } catch {
      AccessibilityInfo.announceForAccessibility('Échec de la mise à jour');
    }
  }

  function confirmDeleteDownload(item) {
    Alert.alert('Supprimer le téléchargement', `Supprimer « ${item.Name} » du stockage local ?`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: async () => {
          await removeDownload(item.Id);
          AccessibilityInfo.announceForAccessibility(`${item.Name} supprimé du stockage`);
        },
      },
    ]);
  }

  // Lance le téléchargement. downloadItem rend la main dès que la tâche native
  // DÉMARRE : la fin réelle (« terminé ») et l'échec sont annoncés par
  // DownloadContext. On n'annonce donc ici que le lancement.
  async function startDownload(item) {
    AccessibilityInfo.announceForAccessibility(`Téléchargement de ${item.Name} lancé`);
    try {
      await downloadItem(item);
    } catch {
      AccessibilityInfo.announceForAccessibility(`Échec du téléchargement de ${item.Name}`);
    }
  }

  async function stopDownload(item) {
    await cancelDownload(item.Id);
    AccessibilityInfo.announceForAccessibility(`Téléchargement de ${item.Name} annulé`);
  }

  /**
   * @param extra actions spécifiques à l'écran, ajoutées en tête.
   */
  function actionsFor(item, extra = []) {
    const acts = [...extra];

    if (isPlayable(item)) {
      if (isDownloaded(item.Id)) {
        acts.push({
          name: labelFor(item, 'Supprimer') + ' téléchargé',
          onPress: () => confirmDeleteDownload(item),
        });
      } else if (isDownloading(item)) {
        acts.push({
          name: 'Annuler le téléchargement',
          onPress: () => stopDownload(item),
        });
      } else {
        acts.push({
          name: labelFor(item, 'Télécharger'),
          onPress: () => startDownload(item),
        });
      }
    }

    acts.push({
      name: item.UserData?.IsFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris',
      onPress: () => toggleFavorite(item),
    });

    acts.push({
      name: item.UserData?.Played ? 'Marquer comme non vu' : 'Marquer comme vu',
      onPress: () => togglePlayed(item),
    });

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

  return { actionsFor, hintFor, downloadBadgeFor };
}
