import React, { useEffect, useSyncExternalStore } from 'react';
import { Alert, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { installedBuild } from '../utils/updater';
import {
  OTHER_APPS,
  cancelApp,
  getOtherAppsState,
  giveUpApp,
  installApp,
  isBusy,
  lookForApp,
  openOtherApp,
  refreshOtherApps,
  sizeText,
  statusText,
  subscribeOtherApps,
} from '../utils/otherApps';
import { announce } from '../utils/announce';
import { tapFeedback } from '../utils/haptics';
import { colors, spacing, ui } from '../theme';

const CODE_PAGE = 'https://github.com/THOMASZIMMER13/jellyaccess';

function openPage(url) {
  Linking.openURL(url).catch(() => announce('Aucun navigateur pour ouvrir cette page'));
}

function AboutButton({ label, a11y, role = 'button', disabled, onPress }) {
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
      accessibilityRole={role}
      accessibilityLabel={a11y || label}
      accessibilityState={{ disabled: !!disabled }}
    >
      <Text style={styles.btnText} accessible={false}>{label}</Text>
    </Pressable>
  );
}

/**
 * Une app : DEUX arrêts du lecteur d'écran, ce qu'elle est et où elle en est,
 * puis son bouton (« Installer, Lisio »). Un échec ajoute la page GitHub.
 */
function OtherAppRow({ app, state, busy }) {
  const status = statusText(app, state);

  async function askToInstall() {
    const found = await lookForApp(app);
    if (!found) return;
    Alert.alert(
      `Installer ${app.name} ?`,
      `Téléchargement de ${sizeText(found.size)} depuis GitHub. Android te demandera ensuite de confirmer.`,
      [
        { text: 'Annuler', style: 'cancel', onPress: () => giveUpApp(app) },
        { text: 'Installer', onPress: () => installApp(app) },
      ],
      { cancelable: true, onDismiss: () => giveUpApp(app) }
    );
  }

  // UN seul bouton, dont le nom et l'action changent : le focus du lecteur
  // d'écran reste dessus quand « Installer » devient « Annuler ».
  let main = { label: 'Installer', onPress: askToInstall, disabled: busy };
  if (state.status === 'installed') main = { label: 'Ouvrir', onPress: () => openOtherApp(app) };
  if (state.status === 'looking' || state.status === 'downloading') {
    main = { label: 'Annuler', onPress: cancelApp };
  }

  return (
    <View style={styles.app}>
      <View
        accessible={true}
        accessibilityLabel={[app.name, app.description, status].filter(Boolean).join('. ').replace(/\.\./g, '.')}
      >
        <Text style={styles.appName}>{app.name}</Text>
        <Text style={styles.text}>{app.description}</Text>
        {status ? (
          <Text style={[styles.text, state.status === 'failed' && styles.error]}>{status}</Text>
        ) : null}
      </View>
      {state.status !== 'unsupported' ? (
        <AboutButton {...main} a11y={`${main.label}, ${app.name}`} />
      ) : null}
      {state.status === 'failed' ? (
        <AboutButton
          label="Page GitHub"
          a11y={`Page GitHub, ${app.name}`}
          role="link"
          onPress={() => openPage(app.page)}
        />
      ) : null}
    </View>
  );
}

function OtherApps() {
  const states = useSyncExternalStore(subscribeOtherApps, getOtherAppsState);
  useEffect(() => {
    refreshOtherApps();
  }, []);
  const busy = Object.values(states).some((s) => isBusy(s.status));
  return (
    <>
      <Text style={styles.heading} accessibilityRole="header">Mes autres applications</Text>
      {OTHER_APPS.map((app) => (
        <OtherAppRow key={app.id} app={app} state={states[app.id]} busy={busy} />
      ))}
    </>
  );
}

/** « À propos », à la fin des Réglages : version, licence, code, autres applications. */
export default function AboutSection() {
  const build = installedBuild();
  const version = Constants.expoConfig?.version || '?';
  return (
    <>
      <Text style={styles.text}>
        {`JellyAccess ${version}${build.versionCode ? `, build ${build.versionCode}` : ''}.`}
      </Text>
      <Text style={styles.text}>
        Code libre, sous licence MIT. Le décodeur audio FFmpeg intégré est sous licence GPL 3.
      </Text>
      <AboutButton
        label="Voir le code sur GitHub"
        role="link"
        onPress={() => openPage(CODE_PAGE)}
      />
      {Platform.OS === 'android' ? <OtherApps /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  text: { color: colors.textDim, fontSize: 14, lineHeight: 20, marginBottom: spacing.xs },
  error: { color: colors.danger, fontWeight: '600' },
  heading: { color: colors.text, fontSize: 18, fontWeight: '700', marginTop: spacing.lg },
  app: {
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  appName: { color: colors.text, fontSize: 17, fontWeight: '600', marginBottom: 2 },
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
