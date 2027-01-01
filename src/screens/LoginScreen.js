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
import * as api from '../api/jellyfin';
import { spokenCode, useQuickConnect } from '../hooks/useQuickConnect';
import FindServer from '../components/FindServer';
import { colors, spacing, ui } from '../theme';

// Nom d'hôte lisible pour les annonces (« jellyfin.maison » plutôt que l'URL).
function hostOf(server) {
  return String(server || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
}

export default function LoginScreen() {
  const {
    login,
    loginWithCode,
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
  // Adresse de secours facultative (souvent l'adresse locale).
  const [altServer, setAltServer] = useState(expired?.altServer || '');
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
    setAltServer(expired.altServer || '');
    setUsername(expired.userName || '');
    AccessibilityInfo.announceForAccessibility(
      `Session expirée, reconnecte-toi. Compte ${expired.userName || ''} sur ${hostOf(expired.server)}.`
    );
    const t = setTimeout(() => passwordRef.current?.focus(), 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiredKey]);

  // Stockage chiffré (SecureStore) illisible : on le dit, sinon l'écran vide est incompréhensible.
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
    checkAddress(doLogin);
  }

  // Avertit avant d'envoyer quoi que ce soit en clair sur Internet.
  function checkAddress(proceed) {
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
              proceed(target);
            },
          },
        ]
      );
      return;
    }
    proceed(target);
  }

  const doLogin = (target) =>
    connect(target, (opts) => login(target, username.trim(), password, opts));

  function fail(msg) {
    setError(msg);
    AccessibilityInfo.announceForAccessibility('Échec : ' + msg);
  }

  // --- Connexion par code : validé sur un appareil déjà connecté ---
  const quick = useQuickConnect({
    onAuthorized: (target, secret) => connect(target, (opts) => loginWithCode(target, secret, opts)),
    onError: fail,
  });

  async function askCode(target) {
    setError(null);
    if (!target) {
      fail("Saisis d'abord l'adresse du serveur.");
      return;
    }
    const code = await quick.start(target);
    if (code) {
      AccessibilityInfo.announceForAccessibility(
        `Ton code : ${spokenCode(code)}. Valide-le sur un appareil déjà connecté`
      );
    }
  }

  async function connect(target, open) {
    setError(null);
    setBusy(true);
    try {
      // Adresse de secours : enregistrée seulement si elle mène au MÊME
      // serveur. Sinon la connexion se fait quand même, sans elle.
      const alt = api.normalizeServer(altServer);
      let altOpts = {};
      let altProblem = null;
      if (alt) {
        const r = await api.checkSameServer(target, alt);
        if (r.ok) altOpts = { altServer: alt, serverId: r.serverId };
        else altProblem = r.reason;
      }
      await open(altOpts);
      AccessibilityInfo.announceForAccessibility(
        altProblem
          ? `Connexion réussie. Adresse de secours non enregistrée : ${altProblem}`
          : 'Connexion réussie'
      );
    } catch (e) {
      fail(e.message || 'Échec de la connexion.');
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

      <FindServer
        disabled={busy}
        onPick={(address) => {
          setServer(address);
          setError(null);
        }}
      />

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
        placeholder="https://..."
        placeholderTextColor={colors.textDim}
      />

      <Text style={styles.label} nativeID="lbl-alt">
        Adresse de secours (facultatif)
      </Text>
      <TextInput
        style={styles.input}
        value={altServer}
        onChangeText={setAltServer}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        accessibilityLabel="Adresse de secours, facultatif, par exemple l'adresse locale"
        placeholder="http://192.168.1.10:8096"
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
        // Annoncé par onSubmit : pas de liveRegion, sinon lu deux fois.
        <Text style={styles.error}>{error}</Text>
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

      {quick.code ? (
        <>
          <Text style={styles.otherHeader} accessibilityRole="header">Ton code</Text>
          <Text style={styles.code} accessibilityLabel={spokenCode(quick.code)}>
            {quick.code}
          </Text>
          <Text style={styles.codeHelp}>
            Sur un appareil déjà connecté à ton compte, ouvre JellyAccess : Réglages, Comptes,
            « Connecter un autre appareil ». Ou, sur le site de ton serveur : ton profil, Quick
            Connect. L'app se connecte toute seule dès que le code est validé, dans les 10 minutes.
          </Text>
          <Pressable
            style={({ pressed }) => [styles.otherBtn, pressed && ui.pressed]}
            onPress={() => {
              tapFeedback();
              quick.cancel();
              AccessibilityInfo.announceForAccessibility('Connexion par code annulée');
            }}
            android_ripple={ui.ripple}
            hitSlop={ui.hitSlop}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Annuler la connexion par code"
          >
            <Text style={styles.otherText} accessible={false}>Annuler</Text>
          </Pressable>
        </>
      ) : (
        <Pressable
          style={({ pressed }) => [styles.otherBtn, styles.codeBtn, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            checkAddress(askCode);
          }}
          disabled={busy}
          android_ripple={ui.ripple}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Se connecter avec un code, sans mot de passe"
          accessibilityState={{ disabled: busy }}
        >
          <Text style={styles.otherText} accessible={false}>Se connecter avec un code</Text>
        </Pressable>
      )}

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
  codeBtn: { marginTop: spacing.lg, alignItems: 'center' },
  code: { color: colors.text, fontSize: 40, fontWeight: '800', letterSpacing: 8 },
  codeHelp: { color: colors.textDim, fontSize: 15, lineHeight: 22, marginVertical: spacing.md },
});
