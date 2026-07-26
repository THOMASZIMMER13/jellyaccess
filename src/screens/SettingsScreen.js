import React from 'react';
import { View, Text, Switch, Pressable, ScrollView, StyleSheet, AccessibilityInfo, Alert, TextInput } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { useSettings, BITRATE_OPTIONS } from '../context/SettingsContext';
import { useA11yFocus } from '../hooks/useA11yFocus';
import { colors, spacing, isLight } from '../theme';

function Row({ label, hint, children }) {
  return (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
        {hint ? <Text style={styles.rowHint}>{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}

export default function SettingsScreen() {
  const { auth, accounts, logout, switchAccount, beginAddAccount, removeAccount } = useAuth();
  const { settings, update } = useSettings();
  const titleRef = useA11yFocus();

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text ref={titleRef} style={styles.header} accessibilityRole="header">
        Réglages
      </Text>

      <Text style={styles.section} accessibilityRole="header">Comptes</Text>
      {accounts.map((a) => {
        const activeAcc = a.userId === auth?.userId;
        return (
          <Pressable
            key={a.userId}
            style={[styles.accountRow, activeAcc && styles.accountRowActive]}
            onPress={() => !activeAcc && switchAccount(a.userId)}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={
              activeAcc
                ? `${a.userName}, compte actif, sur ${a.server}`
                : `Basculer vers ${a.userName} sur ${a.server}`
            }
            accessibilityState={{ selected: activeAcc }}
          >
            <View style={styles.rowText}>
              <Text style={styles.rowLabel} accessible={false}>
                {a.userName} {activeAcc ? '· actif' : ''}
              </Text>
              <Text style={styles.rowHint} accessible={false}>{a.server}</Text>
            </View>
            {accounts.length > 1 ? (
              <Pressable
                onPress={() =>
                  Alert.alert('Retirer ce compte', `Retirer « ${a.userName} » ?`, [
                    { text: 'Annuler', style: 'cancel' },
                    { text: 'Retirer', style: 'destructive', onPress: () => removeAccount(a.userId) },
                  ])
                }
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel={`Retirer le compte ${a.userName}`}
                style={styles.removeAcc}
              >
                <Text style={styles.removeAccText} accessible={false}>Retirer</Text>
              </Pressable>
            ) : null}
          </Pressable>
        );
      })}
      <Pressable
        style={styles.addAcc}
        onPress={beginAddAccount}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel="Ajouter un compte"
      >
        <Text style={styles.addAccText} accessible={false}>+ Ajouter un compte</Text>
      </Pressable>

      <Row
        label="Synchroniser mes réglages"
        hint="Partager mes réglages entre tous mes appareils, via le serveur Jellyfin"
      >
        <Switch
          value={settings.syncSettings !== false}
          onValueChange={(v) => update({ syncSettings: v })}
          accessibilityLabel="Synchroniser les réglages entre appareils"
          trackColor={{ true: colors.accent, false: colors.border }}
        />
      </Row>

      <Text style={styles.section} accessibilityRole="header">Lecture</Text>

      <Row
        label="Audiodescription automatique"
        hint="Choisir la piste audiodescription quand elle existe"
      >
        <Switch
          value={settings.preferAudioDescription}
          onValueChange={(v) => update({ preferAudioDescription: v })}
          accessibilityLabel="Audiodescription automatique"
          trackColor={{ true: colors.accent, false: colors.border }}
        />
      </Row>

      <Row label="Épisode suivant automatique" hint="Enchaîner sans toucher l'écran">
        <Switch
          value={settings.autoPlayNext}
          onValueChange={(v) => update({ autoPlayNext: v })}
          accessibilityLabel="Épisode suivant automatique"
          trackColor={{ true: colors.accent, false: colors.border }}
        />
      </Row>

      <Row
        label="Supprimer après visionnage"
        hint="Effacer un épisode téléchargé une fois terminé, pour libérer de l'espace"
      >
        <Switch
          value={settings.autoDeleteWatched}
          onValueChange={(v) => update({ autoDeleteWatched: v })}
          accessibilityLabel="Supprimer automatiquement les téléchargements après visionnage"
          trackColor={{ true: colors.accent, false: colors.border }}
        />
      </Row>

      <Row
        label="Télécharger le prochain épisode"
        hint="Pré-télécharger l'épisode suivant, uniquement en Wi-Fi"
      >
        <Switch
          value={settings.autoDownloadNext}
          onValueChange={(v) => update({ autoDownloadNext: v })}
          accessibilityLabel="Télécharger automatiquement le prochain épisode en Wi-Fi"
          trackColor={{ true: colors.accent, false: colors.border }}
        />
      </Row>

      <Text style={styles.section} accessibilityRole="header">Qualité de lecture</Text>
      <Text style={styles.sectionHint}>
        « Origine » lit le fichier tel quel, sans effort pour le NAS. Un plafond réduit les
        coupures en 4G mais fait travailler le serveur.
      </Text>
      <View style={styles.chipRowWrap}>
        {BITRATE_OPTIONS.map((o) => (
          <Pressable
            key={o.value}
            style={[styles.chip, settings.maxBitrate === o.value && styles.chipActive]}
            onPress={() => update({ maxBitrate: o.value })}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={o.a11y}
            accessibilityState={{ selected: settings.maxBitrate === o.value }}
          >
            <Text style={styles.chipText} accessible={false}>{o.label}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.section} accessibilityRole="header">Saut avant / arrière</Text>
      <Row label="Reculer">
        <View style={styles.chipRow}>
          {[10, 15, 30].map((s) => (
            <Pressable
              key={s}
              style={[styles.chip, settings.skipBackwardSeconds === s && styles.chipActive]}
              onPress={() => update({ skipBackwardSeconds: s })}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={`Reculer de ${s} secondes`}
              accessibilityState={{ selected: settings.skipBackwardSeconds === s }}
            >
              <Text style={styles.chipText} accessible={false}>{s}s</Text>
            </Pressable>
          ))}
        </View>
      </Row>
      <Row label="Avancer">
        <View style={styles.chipRow}>
          {[15, 30, 60].map((s) => (
            <Pressable
              key={s}
              style={[styles.chip, settings.skipForwardSeconds === s && styles.chipActive]}
              onPress={() => update({ skipForwardSeconds: s })}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={`Avancer de ${s} secondes`}
              accessibilityState={{ selected: settings.skipForwardSeconds === s }}
            >
              <Text style={styles.chipText} accessible={false}>{s}s</Text>
            </Pressable>
          ))}
        </View>
      </Row>

      <Text style={styles.section} accessibilityRole="header">Enregistrement TV</Text>
      <Text style={styles.displayInfo}>
        Adresse et jeton du service d'enregistrement de ton NAS (le jeton est dans
        ~/jellyaccess-recorder/token.txt).
      </Text>
      <Text style={styles.rowLabel}>Adresse du service</Text>
      <TextInput
        style={styles.input}
        value={settings.recorderUrl}
        onChangeText={(v) => update({ recorderUrl: v })}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        accessibilityLabel="Adresse du service d'enregistrement"
        placeholder="http://192.168.1.120:8097"
        placeholderTextColor={colors.textDim}
      />
      <Text style={styles.rowLabel}>Jeton du service</Text>
      <TextInput
        style={styles.input}
        value={settings.recorderToken}
        onChangeText={(v) => update({ recorderToken: v.trim() })}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Jeton du service d'enregistrement"
        placeholder="jeton…"
        placeholderTextColor={colors.textDim}
      />
      <Text style={styles.rowLabel}>Adresse distante (optionnel)</Text>
      <TextInput
        style={styles.input}
        value={settings.recorderUrlRemote}
        onChangeText={(v) => update({ recorderUrlRemote: v.trim() })}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        accessibilityLabel="Adresse distante du service, pour enregistrer hors de chez soi"
        placeholder="https://…  (via proxy inversé)"
        placeholderTextColor={colors.textDim}
      />

      <Text style={styles.section} accessibilityRole="header">Affichage et accessibilité</Text>
      <Text style={styles.displayInfo}>
        JellyAccess suit les réglages d'iOS : thème {isLight ? 'clair' : 'sombre'} (change dans
        Réglages iOS, Luminosité et affichage) ; taille du texte (Réglages iOS, Accessibilité,
        Taille du texte) ; inversion des couleurs (Smart Invert) — les affiches ne sont pas
        inversées. Le zoom d'iOS fonctionne aussi par-dessus l'app.
      </Text>

      <Pressable
        style={styles.logout}
        onPress={logout}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel="Se déconnecter"
      >
        <Text style={styles.logoutText} accessible={false}>Se déconnecter</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  header: { color: colors.text, fontSize: 28, fontWeight: '800', marginBottom: spacing.md },
  section: { color: colors.accent, fontSize: 15, fontWeight: '700', marginTop: spacing.xl, marginBottom: spacing.sm, textTransform: 'uppercase', letterSpacing: 0.5 },
  account: { color: colors.text, fontSize: 17 },
  accountDim: { color: colors.textDim, fontSize: 14, marginTop: 2 },
  displayInfo: { color: colors.textDim, fontSize: 14, lineHeight: 20, marginTop: spacing.xs },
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
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 48,
  },
  accountRowActive: { borderColor: colors.accent },
  removeAcc: { paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center' },
  removeAccText: { color: colors.danger, fontSize: 14, fontWeight: '600' },
  addAcc: { padding: spacing.md, minHeight: 44, justifyContent: 'center' },
  addAccText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  rowText: { flex: 1, marginRight: spacing.md },
  rowLabel: { color: colors.text, fontSize: 17 },
  rowHint: { color: colors.textDim, fontSize: 13, marginTop: 2 },
  chipRow: { flexDirection: 'row', gap: spacing.sm },
  chipRowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  sectionHint: { color: colors.textDim, fontSize: 13, lineHeight: 19 },
  chip: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 40,
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  logout: {
    marginTop: spacing.xl * 2,
    padding: spacing.md,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.danger,
    alignItems: 'center',
  },
  logoutText: { color: colors.danger, fontSize: 17, fontWeight: '700' },
});
