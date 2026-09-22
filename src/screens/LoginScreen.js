import React, { useState } from 'react';
import {
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  AccessibilityInfo,
} from 'react-native';
import { useAuth } from '../context/AuthContext';
import { tapFeedback } from '../utils/haptics';
import { colors, spacing, ui } from '../theme';

export default function LoginScreen() {
  const { login, sessionExpired, addingAccount, cancelAddAccount } = useAuth();

  // Si on arrive ici parce que le jeton a expiré, il faut le dire : sinon le
  // retour brutal à l'écran de connexion est incompréhensible.
  React.useEffect(() => {
    if (sessionExpired) {
      AccessibilityInfo.announceForAccessibility(
        'Session expirée, reconnecte-toi à ton serveur Jellyfin'
      );
    }
  }, [sessionExpired]);
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function onSubmit() {
    setError(null);
    setBusy(true);
    try {
      await login(server.trim(), username.trim(), password);
      AccessibilityInfo.announceForAccessibility('Connexion réussie');
    } catch (e) {
      const msg = e.message || 'Échec de la connexion.';
      setError(msg);
      AccessibilityInfo.announceForAccessibility('Échec : ' + msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.title} accessibilityRole="header">
        JellyAccess
      </Text>
      <Text style={styles.subtitle}>Connexion à ton serveur Jellyfin</Text>

      {sessionExpired ? (
        <Text style={styles.expired} accessibilityLiveRegion="assertive">
          Ta session a expiré. Saisis à nouveau ton mot de passe.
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
        style={styles.input}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        accessibilityLabel="Mot de passe"
        placeholderTextColor={colors.textDim}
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
});
