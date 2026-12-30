import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput } from 'react-native';
import * as api from '../api/jellyfin';
import { announce } from '../utils/announce';
import { tapFeedback } from '../utils/haptics';
import { colors, spacing, ui } from '../theme';

/**
 * « Connecter un autre appareil » (Réglages, Comptes) : valide le code affiché
 * par un autre appareil, qui se connecte alors à ce compte sans mot de passe.
 */
export default function AuthorizeDevice({ auth }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { text, error }

  function say(text, error = false) {
    setMessage({ text, error });
    announce(text);
  }

  async function authorize() {
    if (busy) return;
    if (code.length !== 6) {
      say('Le code a six chiffres', true);
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await api.authorizeQuickConnect(auth.server, auth.token, code);
      setCode('');
      say(`Appareil connecté au compte ${auth.userName}`);
    } catch (e) {
      // Code refusé : champ vidé, prêt pour une nouvelle saisie. Réseau coupé : gardé.
      if (!e.offline) setCode('');
      say(e.message, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Text style={styles.label}>Connecter un autre appareil</Text>
      <Text style={styles.hint}>
        Tape le code affiché par l'autre appareil : il se connectera à ton compte, sans mot de
        passe. N'entre jamais un code que quelqu'un t'a envoyé.
      </Text>
      <TextInput
        style={styles.input}
        value={code}
        onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        accessibilityLabel="Code à six chiffres de l'autre appareil"
        placeholder="123456"
        placeholderTextColor={colors.textDim}
        returnKeyType="done"
        onSubmitEditing={authorize}
      />
      <Pressable
        style={({ pressed }) => [styles.btn, busy && styles.btnOff, pressed && ui.pressed]}
        onPress={() => {
          tapFeedback();
          authorize();
        }}
        disabled={busy}
        android_ripple={ui.ripple}
        hitSlop={ui.hitSlop}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel="Autoriser cet appareil"
        accessibilityState={{ disabled: busy }}
      >
        <Text style={styles.btnText} accessible={false}>
          {busy ? 'Vérification…' : 'Autoriser cet appareil'}
        </Text>
      </Pressable>
      {message ? (
        <Text style={[styles.hint, styles.message, message.error && styles.error]}>{message.text}</Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  label: { color: colors.text, fontSize: 17, marginTop: spacing.lg },
  hint: { color: colors.textDim, fontSize: 13, lineHeight: 19, marginTop: 2 },
  message: { fontSize: 14, marginTop: spacing.sm, marginBottom: spacing.sm },
  error: { color: colors.danger, fontWeight: '600' },
  input: {
    backgroundColor: colors.surface,
    color: colors.text,
    borderRadius: 10,
    padding: spacing.md,
    fontSize: 16,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  btn: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.accent,
  },
  btnOff: { opacity: 0.5 },
  btnText: { color: colors.accent, fontSize: 16, fontWeight: '700' },
});
