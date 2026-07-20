import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  AccessibilityInfo,
} from 'react-native';
import { useAuth } from '../context/AuthContext';
import { colors, spacing } from '../theme';

export default function LoginScreen() {
  const { login } = useAuth();
  const [server, setServer] = useState('https://jellyfin.example.com');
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
      const msg = 'Échec de la connexion. Vérifie l\'adresse, l\'identifiant et le mot de passe.';
      setError(msg);
      AccessibilityInfo.announceForAccessibility(msg);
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
        style={[styles.button, busy && styles.buttonDisabled]}
        onPress={onSubmit}
        disabled={busy}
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
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, paddingTop: spacing.xl * 2, backgroundColor: colors.bg, flexGrow: 1 },
  title: { fontSize: 36, fontWeight: '800', color: colors.text, marginBottom: spacing.xs },
  subtitle: { fontSize: 17, color: colors.textDim, marginBottom: spacing.xl },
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
