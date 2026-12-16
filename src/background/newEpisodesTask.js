/**
 * Tâche de fond Android : nouveaux épisodes → notification.
 *
 * Importée par index.js AVANT l'app : Android peut lancer la tâche alors que
 * l'app est fermée (JavaScript démarré sans écran), elle doit donc être
 * déclarée au chargement du module. Android choisit le moment exact
 * (WorkManager) : au mieux toutes les ~15 min, souvent moins, et l'économie
 * de batterie du téléphone peut la retarder ou la bloquer.
 *
 * La tâche ne télécharge rien elle-même : les épisodes à télécharger sont
 * notés, et le téléchargement part dès que l'app est ouverte en Wi-Fi
 * (components/NewEpisodesWatcher), avec la file habituelle.
 */
import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { readActiveAccount } from '../context/AuthContext';
import { readStoredSettings } from '../context/SettingsContext';
import { runNewEpisodesCheck, summarize } from '../utils/newEpisodes';

export const NEW_EPISODES_TASK = 'jellyaccess-nouveaux-episodes';
const CHANNEL_ID = 'nouveaux-episodes';
const INTERVAL_MINUTES = 60;

// Notification reçue app ouverte : affichée quand même (l'annonce TalkBack
// est faite séparément par l'app quand elle vérifie elle-même).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Nouveaux épisodes',
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

/** Affiche la notification « nouveaux épisodes ». */
export async function postNewEpisodesNotification(episodes) {
  const body = summarize(episodes);
  if (!body) return;
  await ensureChannel();
  await Notifications.scheduleNotificationAsync({
    content: { title: 'JellyAccess', body },
    trigger: Platform.OS === 'android' ? { channelId: CHANNEL_ID } : null,
  });
}

/**
 * Demande l'autorisation d'afficher des notifications (Android 13+).
 * Renvoie vrai si elle est accordée.
 */
export async function requestNotificationPermission() {
  await ensureChannel();
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const asked = await Notifications.requestPermissionsAsync();
  return !!asked.granted;
}

TaskManager.defineTask(NEW_EPISODES_TASK, async () => {
  try {
    const settings = await readStoredSettings();
    if (!settings.notifyNewEpisodes && !settings.autoDownloadNewEpisodes) {
      return BackgroundTask.BackgroundTaskResult.Success;
    }
    const account = await readActiveAccount();
    if (!account) return BackgroundTask.BackgroundTaskResult.Success;
    const { fresh } = await runNewEpisodesCheck({ account, settings });
    if (fresh.length && settings.notifyNewEpisodes) await postNewEpisodesNotification(fresh);
    console.log(`[tâche de fond] nouveaux épisodes vérifiés : ${fresh.length}`);
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (e) {
    console.warn('[tâche de fond] vérification impossible', e?.message);
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Inscrit ou retire la tâche de fond selon les réglages. */
export async function syncNewEpisodesTask(enabled) {
  try {
    const registered = await TaskManager.isTaskRegisteredAsync(NEW_EPISODES_TASK);
    if (enabled && !registered) {
      const status = await BackgroundTask.getStatusAsync();
      if (status !== BackgroundTask.BackgroundTaskStatus.Available) {
        console.warn('[tâche de fond] indisponible sur ce téléphone');
        return false;
      }
      await BackgroundTask.registerTaskAsync(NEW_EPISODES_TASK, {
        minimumInterval: INTERVAL_MINUTES,
      });
      console.log('[tâche de fond] inscrite');
    } else if (!enabled && registered) {
      await BackgroundTask.unregisterTaskAsync(NEW_EPISODES_TASK);
      console.log('[tâche de fond] retirée');
    }
    return true;
  } catch (e) {
    console.warn('[tâche de fond] inscription impossible', e?.message);
    return false;
  }
}
