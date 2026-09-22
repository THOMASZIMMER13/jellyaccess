/**
 * Menu d'actions accessible (Modal maison), déclenché par un APPUI LONG.
 *
 * Pourquoi : les actions d'accessibilité personnalisées de React Native
 * (accessibilityActions + onAccessibilityAction) sont cassées sur Android —
 * TalkBack/Talkforward répond « Action incompatible » (bug RN #47268, non
 * corrigé en 0.81). Ce menu offre un accès fiable aux mêmes actions sur Android,
 * tout en gardant le rotor sur iOS où il fonctionne.
 *
 * Usage :
 *   const showActionMenu = useActionMenu();
 *   showActionMenu('Titre', [{ name, onPress }, …]);
 */
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import {
  Modal,
  View,
  Text,
  Pressable,
  ScrollView,
  StyleSheet,
  AccessibilityInfo,
} from 'react-native';
import { colors, spacing, ui } from '../theme';
import { selectionFeedback } from '../utils/haptics';

const ActionMenuContext = createContext(null);

export function ActionMenuProvider({ children }) {
  const [menu, setMenu] = useState(null); // { title, actions }

  const showActionMenu = useCallback((title, actions) => {
    if (!actions || !actions.length) return;
    setMenu({ title: title || 'Actions', actions });
    AccessibilityInfo.announceForAccessibility(
      `${title || 'Actions'}, ${actions.length} action${actions.length > 1 ? 's' : ''}`
    );
  }, []);

  const close = useCallback(() => setMenu(null), []);

  // Ferme le menu PUIS exécute l'action (petit délai : sur Android, enchaîner un
  // Modal qui se ferme et une Alert/un prompt qui s'ouvre peut se télescoper).
  const run = useCallback(
    (onPress) => {
      selectionFeedback();
      setMenu(null);
      setTimeout(() => {
        try {
          onPress();
        } catch (e) {}
      }, 120);
    },
    []
  );

  const value = useMemo(() => ({ showActionMenu }), [showActionMenu]);

  return (
    <ActionMenuContext.Provider value={value}>
      {children}
      <Modal visible={!!menu} transparent animationType="fade" onRequestClose={close}>
        <View style={styles.backdrop}>
          <View style={styles.card} accessibilityViewIsModal={true}>
            <Text style={styles.title} accessibilityRole="header">
              {menu?.title}
            </Text>
            <ScrollView style={styles.scroll}>
              {menu?.actions.map((a, i) => (
                <Pressable
                  key={`${a.name}-${i}`}
                  style={({ pressed }) => [styles.item, pressed && ui.pressed]}
                  onPress={() => run(a.onPress)}
                  android_ripple={ui.ripple}
                  hitSlop={ui.hitSlop}
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel={a.name}
                >
                  <Text style={styles.itemText} accessible={false}>
                    {a.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            <Pressable
              style={({ pressed }) => [styles.cancel, pressed && ui.pressed]}
              onPress={close}
              android_ripple={ui.ripple}
              hitSlop={ui.hitSlop}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Annuler"
            >
              <Text style={styles.cancelText} accessible={false}>
                Annuler
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ActionMenuContext.Provider>
  );
}

export function useActionMenu() {
  const ctx = useContext(ActionMenuContext);
  return ctx ? ctx.showActionMenu : () => {};
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
    padding: spacing.md,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    maxHeight: '80%',
  },
  title: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '800',
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  scroll: { flexGrow: 0 },
  item: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    minHeight: 52,
    justifyContent: 'center',
    borderRadius: 10,
  },
  itemText: { color: colors.accent, fontSize: 17, fontWeight: '600' },
  cancel: {
    marginTop: spacing.sm,
    paddingVertical: spacing.md,
    minHeight: 52,
    justifyContent: 'center',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  cancelText: { color: colors.textDim, fontSize: 16, fontWeight: '700' },
});
