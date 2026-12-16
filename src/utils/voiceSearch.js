import * as IntentLauncher from 'expo-intent-launcher';

// Recherche vocale : la reconnaissance vocale d'Android (fenêtre système,
// accessible au lecteur d'écran), en français. Renvoie le texte reconnu, ou
// null si l'utilisateur a annulé. Lève une erreur si aucun service de
// reconnaissance vocale n'est installé.
const RECOGNIZE_SPEECH = 'android.speech.action.RECOGNIZE_SPEECH';
const EXTRA_RESULTS = 'android.speech.extra.RESULTS';

export async function listenOnce(prompt = 'Dis ce que tu cherches') {
  const r = await IntentLauncher.startActivityAsync(RECOGNIZE_SPEECH, {
    extra: {
      'android.speech.extra.LANGUAGE_MODEL': 'free_form',
      'android.speech.extra.LANGUAGE': 'fr-FR',
      'android.speech.extra.PROMPT': prompt,
    },
  });
  if (r?.resultCode !== IntentLauncher.ResultCode.Success) return null;
  const list = r?.extra?.[EXTRA_RESULTS];
  const text = Array.isArray(list) ? list[0] : null;
  return text ? String(text).trim() : null;
}
