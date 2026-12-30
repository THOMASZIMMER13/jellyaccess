import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { useAuth } from '../context/AuthContext';
import { useLiveTV } from '../context/LiveTVContext';
import { useSettings } from '../context/SettingsContext';
import { requestNotificationPermission } from '../background/newEpisodesTask';
import { buildBackup, openBackupFile, parseBackup, planImport, saveBackupFile } from '../utils/backup';
import { announce } from '../utils/announce';
import { tapFeedback } from '../utils/haptics';
import { colors, spacing, ui } from '../theme';

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

function BackupButton({ label, disabled, onPress }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.btn, disabled && styles.btnOff, pressed && ui.pressed]}
      onPress={() => {
        tapFeedback();
        onPress();
      }}
      disabled={disabled}
      android_ripple={ui.ripple}
      hitSlop={ui.hitSlop}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
    >
      <Text style={styles.btnText} accessible={false}>{label}</Text>
    </Pressable>
  );
}

/** « Sauvegarde » (Réglages, Android) : exporter et importer les réglages. */
export default function BackupSection() {
  const { settings, update, ready } = useSettings();
  const { accounts, setAltServers } = useAuth();
  const { playlists, addPlaylists, ready: tvReady } = useLiveTV();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { text, error }
  const [plan, setPlan] = useState(null); // changements lus, pas encore appliqués

  function say(text, error = false) {
    setMessage({ text, error });
    announce(text);
  }

  // Une seule action à la fois ; une erreur est toujours dite.
  async function run(what, job) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await job();
    } catch (e) {
      console.warn(`[sauvegarde] ${what}`, e?.message);
      say(`${what} impossible. ${e?.userMessage || "Le fichier n'a pas pu être lu ou écrit."}`, true);
    } finally {
      setBusy(false);
    }
  }

  const write = (withPlaylists) =>
    run('Export', async () => {
      const text = buildBackup({
        settings,
        accounts,
        playlists: withPlaylists ? playlists : [],
        version: Constants.expoConfig?.version,
      });
      say((await saveBackupFile(text)) ? 'Réglages exportés' : 'Export annulé');
    });

  function exportSettings() {
    setPlan(null);
    if (!playlists.length) {
      write(false);
      return;
    }
    Alert.alert(
      'Inclure tes playlists TV ?',
      'Leurs adresses contiennent souvent des identifiants. Si tu les inclus, ne donne ce fichier à personne.',
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Sans les playlists', onPress: () => write(false) },
        { text: 'Avec les playlists', onPress: () => write(true) },
      ],
      { cancelable: true }
    );
  }

  const importSettings = () =>
    run('Import', async () => {
      setPlan(null);
      const text = await openBackupFile();
      if (text == null) {
        say('Import annulé');
        return;
      }
      let next;
      try {
        next = planImport(parseBackup(text), { settings, accounts, playlists });
      } catch (e) {
        e.userMessage = e.message;
        throw e;
      }
      if (!next.lines.length) {
        say(['Rien à changer : tes réglages sont déjà ceux du fichier.', ...next.notes].join(' '));
        return;
      }
      setPlan(next);
      announce(`${plural(next.lines.length, 'changement')}. Lis la liste, puis touche Appliquer`);
    });

  const apply = () =>
    run('Import', async () => {
      const { patch, addresses, playlists: added } = plan;
      const next = { ...patch };
      let refused = false;
      // Même règle que l'interrupteur : pas de notification sans l'accord d'Android.
      if (next.notifyNewEpisodes && !(await requestNotificationPermission().catch(() => false))) {
        delete next.notifyNewEpisodes;
        refused = true;
      }
      if (Object.keys(next).length) update(next);
      if (addresses.length) await setAltServers(addresses);
      if (added.length) addPlaylists(added);
      setPlan(null);
      say(
        refused
          ? 'Réglages importés, sauf la notification : autorise-la dans les réglages Android de JellyAccess'
          : 'Réglages importés'
      );
    });

  return (
    <>
      <Text style={styles.info}>
        Garde tes réglages dans un fichier, pour un nouveau téléphone ou après une réinstallation.
        Les mots de passe, les jetons et les vidéos téléchargées n'y sont jamais.
      </Text>
      <BackupButton
        label="Exporter mes réglages"
        disabled={busy || !ready || !tvReady}
        onPress={exportSettings}
      />
      <BackupButton
        label="Importer des réglages"
        disabled={busy || !ready || !tvReady}
        onPress={importSettings}
      />
      {message ? (
        <Text style={[styles.info, styles.message, message.error && styles.error]}>{message.text}</Text>
      ) : null}
      {plan ? (
        <View style={styles.plan}>
          <Text style={styles.heading} accessibilityRole="header">
            {plural(plan.lines.length, 'changement')}
          </Text>
          {plan.lines.map((line) => (
            <Text key={line} style={styles.line}>{line}</Text>
          ))}
          {plan.notes.map((note) => (
            <Text key={note} style={styles.info}>{note}</Text>
          ))}
          <BackupButton label="Appliquer les changements" disabled={busy} onPress={apply} />
          <BackupButton
            label="Annuler l'import"
            disabled={busy}
            onPress={() => {
              setPlan(null);
              say('Import annulé');
            }}
          />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  info: { color: colors.textDim, fontSize: 14, lineHeight: 20, marginBottom: spacing.xs },
  message: { marginTop: spacing.sm },
  error: { color: colors.danger, fontWeight: '600' },
  plan: { marginTop: spacing.md },
  heading: { color: colors.text, fontSize: 18, fontWeight: '700', marginBottom: spacing.xs },
  line: { color: colors.text, fontSize: 16, lineHeight: 22, paddingVertical: spacing.sm },
  btn: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.accent,
    marginTop: spacing.sm,
  },
  btnOff: { opacity: 0.5 },
  btnText: { color: colors.accent, fontSize: 16, fontWeight: '700' },
});
