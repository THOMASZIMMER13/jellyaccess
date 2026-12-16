import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, TextInput, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { useIsAdmin } from '../hooks/useIsAdmin';
import * as api from '../api/jellyfin';
import { announce } from '../utils/announce';
import { tapFeedback } from '../utils/haptics';
import { colors, spacing, ui } from '../theme';

// Délai avant de relire la fiche après une demande : le serveur ne prévient
// pas de la fin d'une actualisation d'élément.
const RELOAD_AFTER_MS = 10000;

function ToolButton({ label, a11y, onPress, disabled }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.btn, disabled && styles.btnDisabled, pressed && ui.pressed]}
      onPress={() => {
        if (disabled) return;
        tapFeedback();
        onPress();
      }}
      android_ripple={ui.ripple}
      hitSlop={ui.hitSlop}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11y || label}
      accessibilityState={{ disabled: !!disabled }}
    >
      <Text style={styles.btnText} accessible={false}>{label}</Text>
    </Pressable>
  );
}

function errorText(e) {
  return /\b403\b/.test(e?.message || '')
    ? "Ce compte n'a pas les droits d'administrateur sur le serveur."
    : e?.message || 'erreur inconnue';
}

/**
 * Outils d'administration d'un film ou d'une série (fiche), visibles
 * seulement pour un compte administrateur : actualiser (nouveaux fichiers,
 * métadonnées manquantes, tout remplacer) et « Identifier » (choisir la bonne
 * correspondance quand le serveur s'est trompé de film ou de série).
 * `onChanged` relit la fiche.
 */
export default function AdminItemTools({ item, onChanged }) {
  const { auth } = useAuth();
  const isAdmin = useIsAdmin(auth);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const [identifying, setIdentifying] = useState(false);
  const [name, setName] = useState(item.Name || '');
  const [year, setYear] = useState(item.ProductionYear ? String(item.ProductionYear) : '');
  const [results, setResults] = useState(null);
  const timerRef = useRef(null);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  useEffect(() => () => clearTimeout(timerRef.current), []);
  // Autre fiche : outils repliés, recherche effacée.
  useEffect(() => {
    setOpen(false);
    setIdentifying(false);
    setResults(null);
    setMessage('');
    setName(item.Name || '');
    setYear(item.ProductionYear ? String(item.ProductionYear) : '');
  }, [item.Id, item.Name, item.ProductionYear]);

  if (!isAdmin || (item.Type !== 'Movie' && item.Type !== 'Series')) return null;
  const what = item.Type === 'Series' ? 'la série' : 'le film';

  function say(msg, isError = false) {
    setMessage(msg);
    setError(isError);
    announce(msg);
  }

  function reloadLater(doneMsg) {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setBusy(false);
      onChangedRef.current?.();
      say(doneMsg);
    }, RELOAD_AFTER_MS);
  }

  async function runRefresh(mode, label) {
    if (busy) return;
    setBusy(true);
    try {
      await api.refreshItem(auth.server, auth.token, item.Id, mode);
      console.log(`[admin] ${label} : ${item.Name}`);
      say(`${label} demandée au serveur`);
      reloadLater("Fiche rechargée. Si rien n'a changé, le serveur travaille encore : recharge-la dans un moment.");
    } catch (e) {
      setBusy(false);
      console.warn('[admin] actualisation refusée', e?.message);
      say(`Actualisation impossible : ${errorText(e)}`, true);
    }
  }

  function confirmReplace() {
    Alert.alert(
      'Remplacer toutes les métadonnées',
      `Titres, résumés et images de ${what} seront retéléchargés et remplacés. Continuer ?`,
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Remplacer', style: 'destructive', onPress: () => runRefresh('replace', 'Remplacement des métadonnées') },
      ]
    );
  }

  async function search() {
    if (busy) return;
    setBusy(true);
    setResults(null);
    try {
      const list = await api.searchRemoteMatches(auth.server, auth.token, item, { name, year });
      setResults(list);
      say(list.length ? `${list.length} résultat${list.length > 1 ? 's' : ''}` : 'Aucun résultat');
    } catch (e) {
      console.warn('[admin] identification : recherche impossible', e?.message);
      say(`Recherche impossible : ${errorText(e)}`, true);
    } finally {
      setBusy(false);
    }
  }

  function describe(r) {
    const y = r.ProductionYear ? ` (${r.ProductionYear})` : '';
    const src = r.SearchProviderName ? `, ${r.SearchProviderName}` : '';
    return `${r.Name || 'Sans titre'}${y}${src}`;
  }

  function confirmApply(r) {
    Alert.alert(
      'Identifier',
      `Associer ${what} à « ${describe(r)} » ? Ses métadonnées et images seront remplacées.`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Associer',
          onPress: async () => {
            setBusy(true);
            try {
              await api.applyRemoteMatch(auth.server, auth.token, item.Id, r);
              console.log(`[admin] identification appliquée : ${item.Name} → ${describe(r)}`);
              setIdentifying(false);
              setResults(null);
              say('Identification appliquée');
              reloadLater('Fiche rechargée avec la nouvelle identification.');
            } catch (e) {
              setBusy(false);
              console.warn('[admin] identification refusée', e?.message);
              say(`Identification impossible : ${errorText(e)}`, true);
            }
          },
        },
      ]
    );
  }

  return (
    <View style={styles.box}>
      <Pressable
        style={({ pressed }) => [styles.header, pressed && ui.pressed]}
        onPress={() => setOpen((v) => !v)}
        android_ripple={ui.ripple}
        hitSlop={ui.hitSlop}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel="Gérer sur le serveur"
        accessibilityState={{ expanded: open }}
      >
        <Text style={styles.headerText} accessible={false}>Gérer sur le serveur</Text>
        <Text style={styles.chevron} accessible={false}>{open ? '▾' : '▸'}</Text>
      </Pressable>
      {open ? (
        <View style={styles.body}>
          <ToolButton
            label="Rechercher les nouveaux fichiers"
            a11y={`Rechercher les nouveaux fichiers de ${what}`}
            onPress={() => runRefresh('scan', 'Recherche des nouveaux fichiers')}
            disabled={busy}
          />
          <ToolButton
            label="Compléter les métadonnées manquantes"
            onPress={() => runRefresh('missing', 'Recherche des métadonnées manquantes')}
            disabled={busy}
          />
          <ToolButton label="Remplacer toutes les métadonnées" onPress={confirmReplace} disabled={busy} />
          <ToolButton
            label={identifying ? "Fermer l'identification" : 'Identifier'}
            a11y={identifying ? "Fermer l'identification" : `Identifier ${what}, si le serveur s'est trompé`}
            onPress={() => {
              setIdentifying((v) => !v);
              setResults(null);
            }}
            disabled={busy && !identifying}
          />
          {identifying ? (
            <View style={styles.identify}>
              <Text style={styles.label}>Titre</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                accessibilityLabel="Titre à rechercher"
                autoCorrect={false}
                returnKeyType="search"
                onSubmitEditing={search}
              />
              <Text style={styles.label}>Année (facultatif)</Text>
              <TextInput
                style={styles.input}
                value={year}
                onChangeText={(t) => setYear(t.replace(/\D/g, '').slice(0, 4))}
                accessibilityLabel="Année, facultatif"
                keyboardType="number-pad"
              />
              <ToolButton label="Rechercher" onPress={search} disabled={busy || !name.trim()} />
              {results?.map((r, i) => (
                <ToolButton
                  key={`${r.Name}-${r.ProductionYear}-${i}`}
                  label={describe(r)}
                  a11y={`Associer à ${describe(r)}`}
                  onPress={() => confirmApply(r)}
                  disabled={busy}
                />
              ))}
            </View>
          ) : null}
          {busy ? <ActivityIndicator color={colors.accent} style={styles.spinner} /> : null}
          {message ? <Text style={[styles.message, error && styles.warn]}>{message}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: spacing.lg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: spacing.md,
    minHeight: 48,
  },
  headerText: { color: colors.text, fontSize: 17, fontWeight: '700' },
  chevron: { color: colors.textDim, fontSize: 18 },
  body: { marginTop: spacing.sm },
  btn: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    padding: spacing.md,
    minHeight: 48,
    justifyContent: 'center',
    marginTop: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  btnDisabled: { opacity: 0.5 },
  btnText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  identify: { marginTop: spacing.sm },
  label: { color: colors.text, fontSize: 15, marginTop: spacing.sm },
  input: {
    backgroundColor: colors.surface,
    color: colors.text,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: spacing.sm,
    fontSize: 16,
    marginTop: 4,
    minHeight: 48,
  },
  spinner: { marginTop: spacing.sm },
  message: { color: colors.textDim, fontSize: 15, marginTop: spacing.sm },
  warn: { color: colors.danger, fontWeight: '600' },
});
