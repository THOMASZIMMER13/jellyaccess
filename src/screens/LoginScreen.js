import React, { useEffect, useRef, useState } from 'react';
import {
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  AccessibilityInfo,
  Alert,
} from 'react-native';
import { useAuth } from '../context/AuthContext';
import { tapFeedback } from '../utils/haptics';
import { isInsecureRemote } from '../utils/network';
import { colors, spacing, ui } from '../theme';

// Nom d'hôte lisible pour les annonces (« jellyfin.maison » plutôt que l'URL).
function hostOf(server) {
  return String(server || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
}

export default function LoginScreen() {
  const {
    login,
    accounts,
    switchAccount,
    expiredAccount,
    storageError,
    addingAccount,
    cancelAddAccount,
  } = useAuth();

  // Session expirée (et pas un ajout de compte volontaire) : champs pré-remplis.
  const expired = !addingAccount ? expiredAccount : null;
  const [server, setServer] = useState(expired?.server || '');
  const [username, setUsername] = useState(expired?.userName || '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const passwordRef = useRef(null);

  // Autres comptes encore valides : proposés, jamais utilisés d'office.
  const otherAccounts = accounts.filter(
    (a) => a.token && !a.expired && (!expired || a.userId !== expired.userId)
  );

  // Session expirée : pré-remplissage, annonce UNE fois, focus sur le mot de passe.
  const expiredKey = expired ? `${expired.server}|${expired.userId}` : null;
  useEffect(() => {
    if (!expired) return;
    setServer(expired.server || '');
    setUsername(expired.userName || '');
    AccessibilityInfo.announceForAccessibility(
      `Session expirée, reconnecte-toi. Compte ${expired.userName || ''} sur ${hostOf(expired.server)}.`
    );
    const t = setTimeout(() => passwordRef.current?.focus(), 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiredKey]);

  // Trousseau illisible : on le dit, sinon l'écran vide est incompréhensible.
  useEffect(() => {
    if (storageError) {
      AccessibilityInfo.announceForAccessibility(
        'Les comptes enregistrés sont illisibles. Reconnecte-toi à ton serveur Jellyfin.'
      );
    }
  }, [storageError]);

  // Adresse http:// hors réseau local déjà acceptée (une fois par adresse tant
  // que l'écran est ouvert : pas de nouvelle alerte après un mauvais mot de passe).
  const insecureOkRef = useRef(null);

  function onSubmit() {
    const target = server.trim();
    if (isInsecureRemote(target) && insecureOkRef.current !== target) {
      // L'alerte est lue par TalkBack (titre, message, boutons).
      Alert.alert(
        'Connexion non chiffrée',
        `L'adresse ${hostOf(target)} est en http:// et ne fait pas partie de ton réseau local : ` +
          'ton mot de passe et ta session vont transiter en clair sur Internet. ' +
          "Utilise une adresse en https:// si ton serveur le permet.",
        [
          { text: 'Annuler', style: 'cancel' },
          {
            text: 'Continuer quand même',
            style: 'destructive',
            onPress: () => {
              insecureOkRef.current = target;
              doLogin(target);
            },
          },
        ]
      );
      return;
    }
    doLogin(target);
  }

  async function doLogin(target) {
    setError(null);
    setBusy(true);
    try {
      await login(target, username.trim(), password);
      AccessibilityInfo.announceForAccessibility('Connexion réussie');
    } catch (e) {
      const msg = e.message || 'Échec de la connexion.';
      setError(msg);
      AccessibilityInfo.announceForAccessibility('Échec : ' + msg);
    } finally {
      setBusy(false);
    }
  }

  async function chooseOtherAccount(a) {
    tapFeedback();
    await switchAccount(a.userId);
    AccessibilityInfo.announceForAccessibility(`Compte ${a.userName} actif`);
  }

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.title} accessibilityRole="header">
        JellyAccess
      </Text>
      <Text style={styles.subtitle}>Connexion à ton serveur Jellyfin</Text>

      {/* Annoncé par l'effet ci-dessus : pas de liveRegion, pour ne pas le lire deux fois. */}
      {expired ? (
        <Text style={styles.expired}>
          La session de {expired.userName || 'ce compte'} sur {hostOf(expired.server)} a expiré.
          Saisis ton mot de passe pour te reconnecter.
        </Text>
      ) : null}
      {storageError && !expired ? (
        <Text style={styles.expired}>
          Les comptes enregistrés sont illisibles. Reconnecte-toi à ton serveur.
        </Text>
      ) : null}

      <Text style={styles.label} nativeID="lbl-server">
        Adresse du serveur
      </Text>
      <TextInput
        style={styles.input}
        value={server}
        onChangeText={setServer}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        accessibilityLabel="Adresse du serveur"
        accessibilityLabelledBy="lbl-server"
        placeholder="https://..."
        placeholderTextColor={colors.textDim}
      />

      <Text style={styles.label} nativeID="lbl-user">
        Identifiant
      </Text>
      <TextInput
        style={styles.input}
        value={username}
        onChangeText={setUsername}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Identifiant"
        placeholderTextColor={colors.textDim}
      />

      <Text style={styles.label} nativeID="lbl-pass">
        Mot de passe
      </Text>
      <TextInput
        ref={passwordRef}
        style={styles.input}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        accessibilityLabel="Mot de passe"
        placeholderTextColor={colors.textDim}
        returnKeyType="go"
        onSubmitEditing={() => !busy && onSubmit()}
      />

      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="assertive">
          {error}
        </Text>
      ) : null}

      <Pressable
        style={({ pressed }) => [styles.button, busy && styles.buttonDisabled, pressed && ui.pressed]}
        onPress={() => {
          tapFeedback();
          onSubmit();
        }}
        disabled={busy}
        android_ripple={ui.rippleDark}
        hitSlop={ui.hitSlop}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel="Se connecter"
        accessibilityState={{ disabled: busy, busy }}
      >
        {busy ? (
          <ActivityIndicator color={colors.bg} />
        ) : (
          <Text style={styles.buttonText}>Se connecter</Text>
        )}
      </Pressable>

      {/* Session expirée : les autres comptes sont proposés, c'est l'utilisateur qui choisit. */}
      {expired && otherAccounts.length ? (
        <>
          <Text style={styles.otherHeader} accessibilityRole="header">
            Ou utiliser un autre compte
          </Text>
          {otherAccounts.map((a) => (
            <Pressable
              key={`${a.server}|${a.userId}`}
              style={({ pressed }) => [styles.otherBtn, pressed && ui.pressed]}
              onPress={() => chooseOtherAccount(a)}
              android_ripple={ui.ripple}
              hitSlop={ui.hitSlop}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={`Utiliser le compte ${a.userName} sur ${hostOf(a.server)}`}
            >
              <Text style={styles.otherText} accessible={false}>
                {a.userName} · {hostOf(a.server)}
              </Text>
            </Pressable>
          ))}
        </>
      ) : null}

      {addingAccount ? (
        <Pressable
          style={styles.cancel}
          onPress={cancelAddAccount}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Annuler l'ajout de compte et revenir"
        >
          <Text style={styles.cancelText} accessible={false}>
            Annuler
          </Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, paddingTop: spacing.xl * 2, backgroundColor: colors.bg, flexGrow: 1 },
  title: { fontSize: 36, fontWeight: '800', color: colors.text, marginBottom: spacing.xs },
  subtitle: { fontSize: 17, color: colors.textDim, marginBottom: spacing.xl },
  cancel: { marginTop: spacing.lg, padding: spacing.md, alignItems: 'center', minHeight: 48, justifyContent: 'center' },
  cancelText: { color: colors.textDim, fontSize: 16, fontWeight: '600' },
  expired: {
    color: colors.danger,
    fontSize: 16,
    lineHeight: 22,
    marginBottom: spacing.lg,
    fontWeight: '600',
  },
  label: { fontSize: 15, color: colors.textDim, marginBottom: spacing.xs, marginTop: spacing.md },
  input: {
    backgroundColor: colors.surface,
    color: colors.text,
    borderRadius: 10,
    padding: spacing.md,
    fontSize: 17,
    borderWidth: 1,
    borderColor: colors.border,
  },
  button: {
    backgroundColor: colors.accent,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    marginTop: spacing.xl,
    minHeight: 52,
    justifyContent: 'center',
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: colors.bg, fontSize: 18, fontWeight: '700' },
  error: { color: colors.danger, fontSize: 15, marginTop: spacing.md },
  otherHeader: { color: colors.text, fontSize: 17, fontWeight: '700', marginTop: spacing.xl, marginBottom: spacing.sm },
  otherBtn: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.md,
    marginBottom: spacing.sm,
    minHeight: 52,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  otherText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
});
