/**
 * Dialogue de saisie de texte accessible et cross-platform.
 *
 * Remplace `Alert.prompt`, qui n'existe QUE sur iOS : sur Android il renverrait
 * undefined et la fonction serait inutilisable. Ici un Modal maison fonctionne
 * à l'identique sur iOS et Android, et reste pilotable au clavier / lecteur
 * d'écran (VoiceOver et TalkBack).
 *
 * Usage :
 *   const prompt = usePrompt();
 *   const val = await prompt({ title, message, keyboardType });
 *   if (val == null) return; // annulé
 */
import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  AccessibilityInfo,
  Platform,
  Alert,
} from 'react-native';
import { colors, spacing } from '../theme';

const PromptContext = createContext(null);

export function PromptProvider({ children }) {
  const [state, setState] = useState(null); // { title, message, value, keyboardType }
  const resolverRef = useRef(null);

  const prompt = useCallback((opts = {}) => {
    return new Promise((resolve) => {
      // Sur iOS, on privilégie le Alert.prompt natif : il est parfaitement géré
      // par VoiceOver. Le Modal maison ne sert que là où Alert.prompt n'existe
      // pas (Android).
      if (Platform.OS === 'ios' && Alert.prompt) {
        Alert.prompt(
          opts.title || '',
          opts.message || '',
          [
            { text: 'Annuler', style: 'cancel', onPress: () => resolve(null) },
            { text: 'Valider', onPress: (text) => resolve(text ?? '') },
          ],
          'plain-text',
          opts.defaultValue || '',
          opts.keyboardType || 'default'
        );
        return;
      }
      resolverRef.current = resolve;
      setState({
        title: opts.title || '',
        message: opts.message || '',
        value: opts.defaultValue || '',
        keyboardType: opts.keyboardType || 'default',
      });
      if (opts.title) AccessibilityInfo.announceForAccessibility(opts.title);
    });
  }, []);

  // Ferme le dialogue et renvoie le résultat à l'appelant (null = annulé).
  const finish = useCallback((result) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setState(null);
    if (resolve) resolve(result);
  }, []);

  return (
    <PromptContext.Provider value={prompt}>
      {children}
      <Modal
        visible={!!state}
        transparent
        animationType="fade"
        onRequestClose={() => finish(null)}
      >
        <View style={styles.backdrop}>
          <View style={styles.card} accessibilityViewIsModal={true}>
            {state?.title ? (
              <Text style={styles.title} accessibilityRole="header">
                {state.title}
              </Text>
            ) : null}
            {state?.message ? <Text style={styles.message}>{state.message}</Text> : null}
            <TextInput
              style={styles.input}
              value={state?.value ?? ''}
              onChangeText={(t) => setState((s) => (s ? { ...s, value: t } : s))}
              keyboardType={state?.keyboardType || 'default'}
              autoFocus
              accessible={true}
              accessibilityLabel={state?.message || state?.title || 'Saisie'}
              placeholderTextColor={colors.textDim}
              returnKeyType="done"
              onSubmitEditing={() => finish(state?.value ?? '')}
            />
            <View style={styles.row}>
              <Pressable
                style={[styles.btn, styles.btnCancel]}
                onPress={() => finish(null)}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Annuler"
              >
                <Text style={styles.btnCancelText} accessible={false}>
                  Annuler
                </Text>
              </Pressable>
              <Pressable
                style={[styles.btn, styles.btnOk]}
                onPress={() => finish(state?.value ?? '')}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Valider"
              >
                <Text style={styles.btnOkText} accessible={false}>
                  Valider
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </PromptContext.Provider>
  );
}

export function usePrompt() {
  const ctx = useContext(PromptContext);
  if (!ctx) throw new Error('usePrompt doit être utilisé dans un PromptProvider');
  return ctx;
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  title: { color: colors.text, fontSize: 19, fontWeight: '800', marginBottom: spacing.sm },
  message: { color: colors.textDim, fontSize: 15, marginBottom: spacing.md },
  input: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    color: colors.text,
    fontSize: 17,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: 52,
  },
  row: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.md, marginTop: spacing.lg },
  btn: {
    borderRadius: 10,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 48,
    justifyContent: 'center',
  },
  btnCancel: { backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border },
  btnCancelText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  btnOk: { backgroundColor: colors.accent },
  btnOkText: { color: colors.bg, fontSize: 16, fontWeight: '800' },
});
