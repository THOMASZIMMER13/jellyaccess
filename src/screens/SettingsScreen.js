import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Switch, Pressable, ScrollView, StyleSheet, Alert, TextInput, AccessibilityInfo, Platform, Share } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useSettings, BITRATE_OPTIONS } from '../context/SettingsContext';
import { useA11yFocus } from '../hooks/useA11yFocus';
import { useLibraryScan } from '../hooks/useLibraryScan';
import { STILL_WATCHING_OPTIONS } from '../hooks/useStillWatching';
import { requestNewEpisodesCheck } from '../utils/newEpisodes';
import { requestSmartDownloadsRun } from '../utils/smartDownloads';
import { requestNotificationPermission } from '../background/newEpisodesTask';
import { tapFeedback, selectionFeedback } from '../utils/haptics';
import * as recorder from '../api/recorder';
import { isInsecureRemote, hostOf } from '../utils/network';
import * as api from '../api/jellyfin';
import { getLogText, getLogLineCount, clearLog } from '../utils/logBuffer';
import {
  installedBuild,
  getGithubToken,
  setGithubToken,
  checkForUpdate,
  downloadUpdate,
  openInstaller,
} from '../utils/updater';
import { announce } from '../utils/announce';
import AboutSection from '../components/AboutSection';
import AuthorizeDevice from '../components/AuthorizeDevice';
import BackupSection from '../components/BackupSection';
import { colors, spacing, isLight, ui } from '../theme';

// Champs texte du service d'enregistrement, enregistrés en fin de saisie.
const RECORDER_FIELDS = ['recorderUrl', 'recorderToken', 'recorderUrlRemote'];
function pickRecorderFields(s) {
  const out = {};
  for (const f of RECORDER_FIELDS) out[f] = s?.[f] || '';
  return out;
}

// Catégorie dépliable : son contenu ne s'affiche que si on la touche.
function Section({ title, k, open, onToggle, children }) {
  const expanded = open === k;
  return (
    <View style={styles.section}>
      <Pressable
        style={({ pressed }) => [styles.sectionHeader, expanded && styles.sectionHeaderOpen, pressed && ui.pressed]}
        onPress={() => {
          selectionFeedback();
          onToggle(k);
        }}
        android_ripple={ui.ripple}
        hitSlop={ui.hitSlop}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded }}
      >
        <Text style={styles.sectionHeaderText} accessible={false}>{title}</Text>
        <Text style={styles.chevron} accessible={false}>{expanded ? '▾' : '▸'}</Text>
      </Pressable>
      {expanded ? <View style={styles.sectionBody}>{children}</View> : null}
    </View>
  );
}

// Bouton du réglage « Diagnostic » (même aspect que « Tester la connexion »).
function DiagButton({ label, a11y, onPress }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.testBtn, styles.diagBtn, pressed && ui.pressed]}
      onPress={() => {
        tapFeedback();
        onPress();
      }}
      android_ripple={ui.ripple}
      hitSlop={ui.hitSlop}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11y || label}
    >
      <Text style={styles.testBtnText} accessible={false}>{label}</Text>
    </Pressable>
  );
}

// Date lisible : « 28/11/2026 à 10 h 32 » (sans dépendre d'Intl).
function frenchDate(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return 'à une date inconnue';
  const p = (n) => String(n).padStart(2, '0');
  return `le ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} à ${d.getHours()} h ${p(d.getMinutes())}`;
}

// Lignes du journal affichées à l'écran (les plus récentes) ; le partage
// envoie tout le journal.
const LOG_SHOWN = 80;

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

// Interrupteur : UN SEUL arrêt TalkBack (« libellé, interrupteur, activé, aide »).
// Les textes visibles sont masqués au lecteur d'écran ; l'aide est reliée au
// Switch par accessibilityHint.
function Toggle({ label, hint, value, onValueChange, a11y }) {
  return (
    <View style={styles.row}>
      <View
        style={styles.rowText}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
      >
        <Text style={styles.rowLabel}>{label}</Text>
        {hint ? <Text style={styles.rowHint}>{hint}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={(v) => {
          selectionFeedback();
          onValueChange(v);
        }}
        accessibilityLabel={a11y || label}
        accessibilityHint={hint}
        trackColor={{ true: colors.accent, false: colors.border }}
      />
    </View>
  );
}

function Chips({ options, selected, onSelect, labelFor, a11yFor }) {
  return (
    <View style={styles.chipRowWrap}>
      {options.map((o) => {
        const active = selected === o.value;
        return (
          <Pressable
            key={String(o.value)}
            style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && ui.pressed]}
            onPress={() => {
              selectionFeedback();
              onSelect(o.value);
            }}
            android_ripple={ui.ripple}
            hitSlop={ui.hitSlop}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={a11yFor(o)}
            accessibilityState={{ selected: active }}
          >
            <Text style={styles.chipText} accessible={false}>{labelFor(o)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function SettingsScreen() {
  const { auth, accounts, logout, switchAccount, beginAddAccount, removeAccount, setAltServer } = useAuth();
  const { settings, update } = useSettings();
  const titleRef = useA11yFocus();
  const [open, setOpen] = useState(null); // catégorie dépliée
  // Actualisation des médiathèques (section visible pour un administrateur).
  const libScan = useLibraryScan(auth);
  const [testResult, setTestResult] = useState(null);
  // --- Adresse de secours du serveur (compte actif) ---
  const [altDraft, setAltDraft] = useState(auth?.altServer || '');
  const [altBusy, setAltBusy] = useState(false);
  const [altMessage, setAltMessage] = useState('');
  const [altError, setAltError] = useState(false);
  const [altSuggestion, setAltSuggestion] = useState(null);
  const [usingAlt, setUsingAlt] = useState(false);
  const authServer = auth?.server;
  const authAlt = auth?.altServer;

  // Compte changé : champ remis à son adresse de secours, adresse locale
  // annoncée par le serveur proposée s'il n'y en a pas encore.
  useEffect(() => {
    setAltDraft(authAlt || '');
    setAltMessage('');
    setAltSuggestion(null);
    if (!authServer || authAlt) return undefined;
    let alive = true;
    api.suggestLocalAddress(authServer).then((u) => alive && setAltSuggestion(u));
    return () => {
      alive = false;
    };
  }, [authServer, authAlt]);

  // Adresse utilisée (principale ou secours), tenue à jour.
  useEffect(() => {
    if (!authServer) return undefined;
    const refresh = () => setUsingAlt(api.baseFor(authServer) !== api.normalizeServer(authServer));
    refresh();
    return api.subscribeServerAddress(refresh);
  }, [authServer]);

  const saveAltServer = async () => {
    if (altBusy || !auth) return;
    const target = api.normalizeServer(altDraft);
    if (!target) {
      AccessibilityInfo.announceForAccessibility('Saisis d’abord une adresse');
      return;
    }
    setAltBusy(true);
    setAltMessage('Vérification…');
    setAltError(false);
    try {
      const r = await api.checkSameServer(auth.server, target);
      if (!r.ok) {
        setAltMessage(r.reason);
        setAltError(true);
        AccessibilityInfo.announceForAccessibility(r.reason);
        return;
      }
      await setAltServer(auth.userId, target, r.serverId);
      await api.probeServer(auth.server);
      setAltMessage('Adresse de secours enregistrée.');
      AccessibilityInfo.announceForAccessibility('Adresse de secours enregistrée');
    } catch (e) {
      setAltMessage('Enregistrement impossible.');
      setAltError(true);
      console.warn('[réglages] adresse de secours', e?.message);
    } finally {
      setAltBusy(false);
    }
  };

  const removeAltServer = async () => {
    if (!auth) return;
    await setAltServer(auth.userId, '');
    setAltMessage('');
    AccessibilityInfo.announceForAccessibility('Adresse de secours retirée');
  };

  const [logShown, setLogShown] = useState(null); // texte du journal affiché, ou null

  // --- Mise à jour de l'app (voir src/utils/updater.js) ---
  const [hasGithubToken, setHasGithubToken] = useState(false);
  const [tokenDraft, setTokenDraft] = useState('');
  const [updateInfo, setUpdateInfo] = useState(null); // résultat de checkForUpdate
  const [updateBusy, setUpdateBusy] = useState(null); // 'check' | 'download' | null
  const [updateProgress, setUpdateProgress] = useState(0);
  const [updateMessage, setUpdateMessage] = useState('');
  const [updateError, setUpdateError] = useState(false);
  const lastProgressAnnounce = useRef(0);

  useEffect(() => {
    getGithubToken().then((t) => setHasGithubToken(!!t));
  }, []);

  const build = installedBuild();
  const buildLabel = build.shortCommit
    ? `Version installée : build ${build.versionCode ?? '?'}, ${frenchDate(build.builtAt)} (commit ${build.shortCommit}).`
    : 'Version installée : build local (sans numéro de commit).';

  const showUpdateMessage = (text, isError = false) => {
    setUpdateMessage(text);
    setUpdateError(isError);
  };

  const saveGithubToken = async () => {
    const t = tokenDraft.trim();
    if (!t) {
      AccessibilityInfo.announceForAccessibility('Colle d’abord le jeton');
      return;
    }
    try {
      await setGithubToken(t);
      setTokenDraft('');
      setHasGithubToken(true);
      // Longueur et début seulement : de quoi vérifier que le collage est
      // complet, sans relire le jeton entier.
      const prefix = t.startsWith('github_pat_') ? ', commence par github_pat' : '';
      AccessibilityInfo.announceForAccessibility(
        `Jeton GitHub enregistré, ${t.length} caractères${prefix}`
      );
    } catch (e) {
      showUpdateMessage('Jeton impossible à enregistrer.', true);
      console.warn('[mise à jour] enregistrement du jeton impossible', e?.message);
    }
  };

  const confirmClearGithubToken = () => {
    Alert.alert('Effacer le jeton GitHub', 'Les mises à jour restent possibles sans jeton (dépôt public).', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Effacer',
        style: 'destructive',
        onPress: async () => {
          await setGithubToken('').catch(() => {});
          setHasGithubToken(false);
          setUpdateInfo(null);
          AccessibilityInfo.announceForAccessibility('Jeton GitHub effacé');
        },
      },
    ]);
  };

  const runUpdateCheck = async () => {
    if (updateBusy) return;
    setUpdateBusy('check');
    showUpdateMessage('');
    try {
      const r = await checkForUpdate();
      setUpdateInfo(r);
      showUpdateMessage(
        r.available
          ? `Nouvelle version disponible, publiée ${frenchDate(r.publishedAt)} (commit ${r.shortCommit}).`
          : 'Tu as déjà la dernière version.'
      );
    } catch (e) {
      setUpdateInfo(null);
      showUpdateMessage(e.message, true);
    } finally {
      setUpdateBusy(null);
    }
  };

  const runUpdateInstall = async () => {
    if (updateBusy || !updateInfo?.available) return;
    setUpdateBusy('download');
    setUpdateProgress(0);
    lastProgressAnnounce.current = 0;
    showUpdateMessage('Téléchargement de la mise à jour…');
    try {
      const uri = await downloadUpdate(updateInfo.asset, (f) => {
        setUpdateProgress(f);
        // Annonce tous les 25 % (pas à chaque octet).
        const step = Math.floor(f * 4);
        if (step > lastProgressAnnounce.current && step < 4) {
          lastProgressAnnounce.current = step;
          announce(`Mise à jour : ${step * 25} %`);
        }
      });
      showUpdateMessage('Téléchargement terminé : touche Installer dans la fenêtre d’Android.');
      if ((await openInstaller(uri)) === 'refused') {
        throw new Error('Android a refusé la mise à jour.');
      }
    } catch (e) {
      showUpdateMessage(e.message || 'Mise à jour impossible.', true);
      console.warn('[mise à jour] échec', e?.message);
    } finally {
      setUpdateBusy(null);
    }
  };

  const shareLog = async () => {
    const text = getLogText();
    if (!text) {
      AccessibilityInfo.announceForAccessibility('Le journal est vide');
      return;
    }
    try {
      await Share.share({ title: 'Journal JellyAccess', message: text });
    } catch (e) {
      console.warn('[réglages] partage du journal impossible', e?.message);
    }
  };

  const confirmClearLog = () => {
    Alert.alert('Effacer le journal', 'Effacer toutes les lignes du journal ?', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Effacer',
        style: 'destructive',
        onPress: async () => {
          await clearLog();
          setLogShown(null);
          AccessibilityInfo.announceForAccessibility('Journal effacé');
        },
      },
    ]);
  };

  // Replier une catégorie démonte ses champs : la saisie en cours est
  // enregistrée avant (onEndEditing n'est pas garanti dans ce cas).
  const toggle = (k) => {
    commitDraft();
    setOpen((o) => (o === k ? null : k));
  };

  // --- Champs du service d'enregistrement : brouillon local ---
  // La frappe ne modifie que le brouillon ; l'enregistrement (AsyncStorage,
  // SecureStore pour le jeton, synchro serveur) se fait à la fin de la saisie
  // (onEndEditing), et non à chaque caractère.
  const [draft, setDraft] = useState(() => pickRecorderFields(settings));
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const editingRef = useRef(null); // champ en cours de saisie

  // Réglages modifiés ailleurs (autre appareil, migration) : le brouillon suit,
  // sauf le champ en cours de saisie.
  const { recorderUrl, recorderToken, recorderUrlRemote } = settings;
  useEffect(() => {
    const fresh = { recorderUrl, recorderToken, recorderUrlRemote };
    setDraft((d) => {
      let changed = false;
      const next = { ...d };
      for (const f of RECORDER_FIELDS) {
        const v = fresh[f] || '';
        if (editingRef.current !== f && d[f] !== v) {
          next[f] = v;
          changed = true;
        }
      }
      return changed ? next : d;
    });
  }, [recorderUrl, recorderToken, recorderUrlRemote]);

  // Enregistre les champs du brouillon qui diffèrent des réglages (nettoyés
  // des espaces). Renvoie les réglages tels qu'ils seront après l'écriture.
  const commitDraft = useCallback(() => {
    const current = settingsRef.current;
    const patch = {};
    for (const f of RECORDER_FIELDS) {
      const v = (draftRef.current[f] || '').trim();
      if (v !== (current[f] || '')) patch[f] = v;
    }
    if (Object.keys(patch).length) update(patch);
    return { ...current, ...patch };
  }, [update]);

  // Écran quitté pendant une saisie (autre onglet, retour, fermeture) :
  // onEndEditing n'est pas garanti, on enregistre quand même. useFocusEffect
  // couvre le changement d'onglet, où l'écran reste monté.
  useFocusEffect(useCallback(() => () => commitDraft(), [commitDraft]));

  function draftProps(field) {
    return {
      value: draft[field],
      onChangeText: (v) => setDraft((d) => ({ ...d, [field]: v })),
      onFocus: () => {
        editingRef.current = field;
      },
      onEndEditing: () => {
        editingRef.current = null;
        commitDraft();
        if (field === 'recorderUrlRemote') warnIfInsecure();
      },
    };
  }

  // L'avertissement « http:// » apparaît sans annonce pendant la frappe ; il
  // est annoncé UNE fois en fin de saisie, et plus pour la même adresse.
  const warnedUrlRef = useRef(null);
  function warnIfInsecure() {
    const url = (draftRef.current.recorderUrlRemote || '').trim();
    if (!isInsecureRemote(url)) {
      warnedUrlRef.current = null;
      return;
    }
    if (warnedUrlRef.current === url) return;
    warnedUrlRef.current = url;
    AccessibilityInfo.announceForAccessibility(
      'Attention : adresse distante en http, le jeton du service circulera en clair sur Internet.'
    );
  }

  async function testRecorder() {
    // Le test porte sur ce qui vient d'être tapé (et l'enregistre).
    const values = commitDraft();
    setTestResult('Test en cours…');
    AccessibilityInfo.announceForAccessibility('Test en cours');
    try {
      await recorder.health(values);
      setTestResult('✓ Service joignable, adresse et jeton valides');
      AccessibilityInfo.announceForAccessibility('Service d’enregistrement joignable, tout est bon');
    } catch (e) {
      setTestResult('✗ ' + (e.message || 'Service injoignable'));
      AccessibilityInfo.announceForAccessibility('Échec : ' + (e.message || 'service injoignable'));
    }
  }

  const skipBack = [10, 15, 30].map((v) => ({ value: v }));
  const skipFwd = [15, 30, 60].map((v) => ({ value: v }));
  const parallelChoices = [1, 2, 3, 4].map((v) => ({ value: v }));

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text ref={titleRef} style={styles.header} accessibilityRole="header">Réglages</Text>

      {/* ------- COMPTES ------- */}
      <Section title="Comptes" k="comptes" open={open} onToggle={toggle}>
        {accounts.map((a) => {
          const activeAcc = a.userId === auth?.userId;
          // Deux boutons FRÈRES dans la ligne (et non « Retirer » imbriqué dans
          // le bouton du compte, que TalkBack ne pouvait pas atteindre).
          return (
            <View key={a.userId} style={[styles.accountRow, activeAcc && styles.accountRowActive]}>
              <Pressable
                style={styles.accountMain}
                onPress={() => {
                  if (activeAcc) return;
                  switchAccount(a.userId);
                  // Compte expiré : l'écran de connexion annonce déjà la session expirée.
                  if (!a.expired) AccessibilityInfo.announceForAccessibility(`Compte ${a.userName} actif`);
                }}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel={
                  activeAcc
                    ? `${a.userName}, compte actif, sur ${a.server}`
                    : `Basculer vers ${a.userName} sur ${a.server}${
                        a.expired ? ', session expirée, mot de passe à ressaisir' : ''
                      }`
                }
                accessibilityState={{ selected: activeAcc }}
              >
                <Text style={styles.rowLabel} accessible={false}>
                  {a.userName} {activeAcc ? '· actif' : a.expired ? '· session expirée' : ''}
                </Text>
                <Text style={styles.rowHint} accessible={false}>{a.server}</Text>
              </Pressable>
              {accounts.length > 1 ? (
                <Pressable
                  onPress={() =>
                    Alert.alert('Retirer ce compte', `Retirer « ${a.userName} » ?`, [
                      { text: 'Annuler', style: 'cancel' },
                      {
                        text: 'Retirer',
                        style: 'destructive',
                        onPress: () => {
                          removeAccount(a.userId);
                          AccessibilityInfo.announceForAccessibility(`Compte ${a.userName} retiré`);
                        },
                      },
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
            </View>
          );
        })}
        <Pressable
          style={({ pressed }) => [styles.addAcc, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            beginAddAccount();
          }}
          android_ripple={ui.ripple}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Ajouter un compte"
        >
          <Text style={styles.addAccText} accessible={false}>+ Ajouter un compte</Text>
        </Pressable>

        {/* Adresse de secours du compte actif (souvent l'adresse locale). */}
        {auth ? (
          <>
            <Text style={styles.rowLabel}>Adresse de secours (facultatif)</Text>
            <Text style={styles.rowHint}>
              Utilisée quand l'adresse principale ne répond pas. Chez toi, l'adresse locale est
              préférée si elle répond.
            </Text>
            <Text style={styles.displayInfo}>
              Adresse utilisée : {usingAlt ? 'secours' : 'principale'} ({hostOf(api.baseFor(auth.server))})
            </Text>
            <TextInput
              style={styles.input}
              value={altDraft}
              onChangeText={setAltDraft}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              accessibilityLabel="Adresse de secours du serveur"
              placeholder="http://192.168.1.10:8096"
              placeholderTextColor={colors.textDim}
            />
            {altSuggestion && altSuggestion !== api.normalizeServer(altDraft) ? (
              <>
                <Text style={styles.displayInfo}>Adresse locale trouvée : {altSuggestion}</Text>
                <DiagButton
                  label="Utiliser cette adresse"
                  a11y={`Utiliser l'adresse locale trouvée, ${altSuggestion}`}
                  onPress={() => setAltDraft(altSuggestion)}
                />
              </>
            ) : null}
            {isInsecureRemote(altDraft) ? (
              <Text style={styles.warn}>
                Attention : cette adresse est en http:// et passe par Internet. Ta session y
                circulerait en clair. Utilise une adresse en https://.
              </Text>
            ) : null}
            <DiagButton
              label={altBusy ? 'Vérification…' : 'Tester et enregistrer'}
              a11y="Tester et enregistrer l'adresse de secours"
              onPress={saveAltServer}
            />
            {auth.altServer ? (
              <DiagButton label="Retirer l'adresse de secours" onPress={removeAltServer} />
            ) : null}
            {altMessage ? (
              <Text style={[styles.displayInfo, altError && styles.warn]}>{altMessage}</Text>
            ) : null}
          </>
        ) : null}

        {auth ? <AuthorizeDevice auth={auth} /> : null}

        <Toggle
          label="Synchroniser mes réglages"
          hint="Partager mes réglages entre tous mes appareils, via le serveur Jellyfin"
          value={settings.syncSettings !== false}
          onValueChange={(v) => update({ syncSettings: v })}
          a11y="Synchroniser les réglages entre appareils"
        />

        <Pressable
          style={({ pressed }) => [styles.logout, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            const name = auth?.userName;
            logout();
            AccessibilityInfo.announceForAccessibility(name ? `Déconnecté de ${name}` : 'Déconnecté');
          }}
          android_ripple={ui.ripple}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Se déconnecter"
        >
          <Text style={styles.logoutText} accessible={false}>Se déconnecter</Text>
        </Pressable>
      </Section>

      {/* ------- LECTURE ------- */}
      <Section title="Lecture" k="lecture" open={open} onToggle={toggle}>
        <Toggle
          label="Audiodescription automatique"
          hint="Choisir la piste audiodescription quand elle existe"
          value={settings.preferAudioDescription}
          onValueChange={(v) => update({ preferAudioDescription: v })}
        />
        <Toggle
          label="Décoder le son sur le téléphone"
          hint="Dolby, DTS et TrueHD lus tels quels par l'app, sans conversion par le serveur. À désactiver si le son ne marche pas"
          value={settings.localAudioDecoding !== false}
          onValueChange={(v) => update({ localAudioDecoding: v })}
          a11y="Décoder le son Dolby et DTS sur le téléphone"
        />
        <Toggle
          label="Épisode suivant automatique"
          hint="Enchaîner sans toucher l'écran"
          value={settings.autoPlayNext}
          onValueChange={(v) => update({ autoPlayNext: v })}
        />
        <Row
          label="Tu regardes toujours ?"
          hint="Met la lecture en pause après plusieurs épisodes enchaînés sans aucun geste, si tu t'endors"
        >
          <Chips
            options={STILL_WATCHING_OPTIONS.map((v) => ({ value: v }))}
            selected={settings.stillWatchingAfter || 0}
            onSelect={(v) => update({ stillWatchingAfter: v })}
            labelFor={(o) => (o.value ? `${o.value} épisodes` : 'Jamais')}
            a11yFor={(o) =>
              o.value ? `Pause après ${o.value} épisodes sans geste` : 'Ne jamais mettre en pause'
            }
          />
        </Row>
        <Toggle
          label="Supprimer après visionnage"
          hint="Effacer un épisode téléchargé une fois terminé, pour libérer de l'espace"
          value={settings.autoDeleteWatched}
          onValueChange={(v) => update({ autoDeleteWatched: v })}
          a11y="Supprimer automatiquement les téléchargements après visionnage"
        />
        <Toggle
          label="Télécharger le prochain épisode"
          hint="Pré-télécharger l'épisode suivant, uniquement en Wi-Fi"
          value={settings.autoDownloadNext}
          onValueChange={(v) => update({ autoDownloadNext: v })}
          a11y="Télécharger automatiquement le prochain épisode en Wi-Fi"
        />
        <Row label="Présenter au démarrage">
          <Chips
            options={[{ value: 'off' }, { value: 'title' }, { value: 'full' }]}
            selected={settings.introduceEpisode || 'title'}
            onSelect={(v) => update({ introduceEpisode: v })}
            labelFor={(o) => ({ off: 'Non', title: 'Titre', full: 'Titre et résumé' })[o.value]}
            a11yFor={(o) =>
              ({
                off: 'Ne rien annoncer au démarrage',
                title: 'Annoncer le titre et la reprise',
                full: 'Annoncer le titre, la reprise et le résumé',
              })[o.value]
            }
          />
        </Row>
        <Row label="Téléchargements simultanés">
          <Chips
            options={parallelChoices}
            selected={settings.maxParallelDownloads ?? 2}
            onSelect={(v) => update({ maxParallelDownloads: v })}
            labelFor={(o) => `${o.value}`}
            a11yFor={(o) => `${o.value} téléchargement${o.value > 1 ? 's' : ''} à la fois`}
          />
        </Row>
        <Row label="Reculer de">
          <Chips
            options={skipBack}
            selected={settings.skipBackwardSeconds}
            onSelect={(v) => update({ skipBackwardSeconds: v })}
            labelFor={(o) => `${o.value}s`}
            a11yFor={(o) => `Reculer de ${o.value} secondes`}
          />
        </Row>
        <Row label="Avancer de">
          <Chips
            options={skipFwd}
            selected={settings.skipForwardSeconds}
            onSelect={(v) => update({ skipForwardSeconds: v })}
            labelFor={(o) => `${o.value}s`}
            a11yFor={(o) => `Avancer de ${o.value} secondes`}
          />
        </Row>
      </Section>

      {/* ------- SON SEUL ------- */}
      <Section title="Son seul, sans image" k="sonseul" open={open} onToggle={toggle}>
        <Text style={styles.displayInfo}>
          Le serveur n'envoie que le son de l'épisode (audiodescription comprise) : beaucoup
          moins de données et des téléchargements bien plus légers.
        </Text>
        <Row label="En lecture">
          <Chips
            options={[{ value: 'off' }, { value: 'mobile' }, { value: 'always' }]}
            selected={settings.audioOnlyMode || 'off'}
            onSelect={(v) => update({ audioOnlyMode: v })}
            labelFor={(o) => ({ off: 'Jamais', mobile: 'Hors Wi-Fi', always: 'Toujours' })[o.value]}
            a11yFor={(o) =>
              ({
                off: 'Son seul : jamais, vidéo complète',
                mobile: 'Son seul hors Wi-Fi, en données mobiles',
                always: 'Son seul toujours',
              })[o.value]
            }
          />
        </Row>
        <Toggle
          label="Télécharger le son seul"
          hint="MP3 d'environ 20 Mo par épisode de 20 minutes, au lieu de la vidéo"
          value={!!settings.audioOnlyDownloads}
          onValueChange={(v) => update({ audioOnlyDownloads: v })}
        />
      </Section>

      {/* ------- TÉLÉCHARGEMENTS INTELLIGENTS ------- */}
      <Section title="Téléchargements intelligents" k="intelligents" open={open} onToggle={toggle}>
        <Toggle
          label="Téléchargements intelligents"
          hint="Garder les prochains épisodes des séries suivies, en Wi-Fi. Ceux qu'ils ont téléchargés sont effacés une fois vus ; tes téléchargements faits à la main ne sont jamais effacés"
          value={!!settings.smartDownloads}
          onValueChange={(v) => {
            update({ smartDownloads: v });
            if (v) setTimeout(requestSmartDownloadsRun, 1500);
          }}
        />
        <Row label="Épisodes gardés par série">
          <Chips
            options={[1, 2, 3, 4, 5].map((v) => ({ value: v }))}
            selected={settings.smartDownloadsCount || 2}
            onSelect={(v) => update({ smartDownloadsCount: v })}
            labelFor={(o) => `${o.value}`}
            a11yFor={(o) => `${o.value} épisode${o.value > 1 ? 's' : ''} par série`}
          />
        </Row>
        <Row label="Séries suivies">
          <Chips
            options={[{ value: 'inprogress' }, { value: 'favorites' }]}
            selected={settings.smartDownloadsScope || 'inprogress'}
            onSelect={(v) => update({ smartDownloadsScope: v })}
            labelFor={(o) => (o.value === 'inprogress' ? 'En cours' : 'Mes favoris')}
            a11yFor={(o) =>
              o.value === 'inprogress' ? 'Séries en cours, celles de À suivre' : 'Mes séries favorites'
            }
          />
        </Row>
        <DiagButton
          label="Mettre à jour maintenant"
          a11y="Mettre à jour les téléchargements intelligents maintenant"
          onPress={() => {
            if (!settings.smartDownloads) {
              announce("Active d'abord les téléchargements intelligents");
              return;
            }
            announce('Mise à jour des téléchargements intelligents');
            requestSmartDownloadsRun();
          }}
        />
      </Section>

      {/* ------- NOUVEAUX ÉPISODES ------- */}
      <Section title="Nouveaux épisodes" k="nouveaux" open={open} onToggle={toggle}>
        <Toggle
          label="Annoncer les nouveaux épisodes"
          hint="Au lancement et au retour dans l'app, résumé des épisodes arrivés sur le serveur"
          value={settings.announceNewEpisodes !== false}
          onValueChange={(v) => update({ announceNewEpisodes: v })}
        />
        <Row label="Séries concernées">
          <Chips
            options={[{ value: 'all' }, { value: 'favorites' }]}
            selected={settings.newEpisodesScope || 'all'}
            onSelect={(v) => update({ newEpisodesScope: v })}
            labelFor={(o) => (o.value === 'all' ? 'Toutes' : 'Mes favoris')}
            a11yFor={(o) =>
              o.value === 'all' ? 'Toutes les séries' : 'Seulement mes séries favorites'
            }
          />
        </Row>
        <Toggle
          label="Notification"
          hint="Prévenir même app fermée. Android choisit le moment, environ toutes les heures"
          value={!!settings.notifyNewEpisodes}
          onValueChange={async (v) => {
            if (!v) {
              update({ notifyNewEpisodes: false });
              return;
            }
            const granted = await requestNotificationPermission().catch(() => false);
            if (granted) {
              update({ notifyNewEpisodes: true });
              announce('Notifications activées');
            } else {
              announce('Notifications refusées : autorise-les dans les réglages Android de JellyAccess');
            }
          }}
          a11y="Notification des nouveaux épisodes"
        />
        <Toggle
          label="Télécharger les nouveaux épisodes"
          hint="Séries favorites uniquement, en Wi-Fi, dès que l'app est ouverte"
          value={!!settings.autoDownloadNewEpisodes}
          onValueChange={(v) => update({ autoDownloadNewEpisodes: v })}
          a11y="Télécharger automatiquement les nouveaux épisodes des séries favorites, en Wi-Fi"
        />
        <DiagButton label="Vérifier maintenant" onPress={requestNewEpisodesCheck} />
      </Section>

      {/* ------- QUALITÉ ------- */}
      <Section title="Qualité de lecture" k="qualite" open={open} onToggle={toggle}>
        <Text style={styles.sectionHint}>
          « Origine » lit le fichier tel quel, sans effort pour le serveur. Un plafond réduit les
          coupures en 4G mais fait travailler le serveur.
        </Text>
        <Chips
          options={BITRATE_OPTIONS}
          selected={settings.maxBitrate}
          onSelect={(v) => update({ maxBitrate: v })}
          labelFor={(o) => o.label}
          a11yFor={(o) => o.a11y}
        />
      </Section>

      {/* ------- ENREGISTREMENT TV ------- */}
      <Section title="Enregistrement TV" k="enregistrement" open={open} onToggle={toggle}>
        <Text style={styles.displayInfo}>
          Adresse et jeton du service d'enregistrement (fournis lors de la configuration du service
          sur ton serveur).
        </Text>
        <Text style={styles.rowLabel}>Adresse du service</Text>
        <TextInput
          style={styles.input}
          {...draftProps('recorderUrl')}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Adresse du service d'enregistrement"
          placeholder="http://192.168.1.10:8097"
          placeholderTextColor={colors.textDim}
        />
        <Text style={styles.rowLabel}>Jeton du service</Text>
        <TextInput
          style={styles.input}
          {...draftProps('recorderToken')}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Jeton du service d'enregistrement"
          placeholder="jeton…"
          placeholderTextColor={colors.textDim}
        />
        <Text style={styles.rowLabel}>Adresse distante (optionnel)</Text>
        <TextInput
          style={styles.input}
          {...draftProps('recorderUrlRemote')}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Adresse distante du service, pour enregistrer hors de chez soi"
          placeholder="https://…  (via proxy inversé)"
          placeholderTextColor={colors.textDim}
        />
        {/* Adresse distante en http:// vers Internet : le jeton circulerait en
            clair. Simple avertissement (lu au balayage, sans liveRegion pour ne
            pas parler à chaque frappe), rien n'est bloqué. */}
        {isInsecureRemote(draft.recorderUrlRemote) ? (
          <Text style={styles.warn}>
            Attention : cette adresse est en http:// et passe par Internet. Le jeton du service et
            les enregistrements y circulent en clair. Utilise une adresse en https:// (proxy
            inversé avec certificat).
          </Text>
        ) : null}
        <Pressable
          style={({ pressed }) => [styles.testBtn, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            testRecorder();
          }}
          android_ripple={ui.ripple}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Tester la connexion au service d'enregistrement"
        >
          <Text style={styles.testBtnText} accessible={false}>Tester la connexion</Text>
        </Pressable>
        {testResult ? (
          // Résultat annoncé par testRecorder : pas de liveRegion (doublon).
          <Text style={[styles.testResult, testResult.startsWith('✓') && styles.testOk]}>
            {testResult}
          </Text>
        ) : null}
      </Section>

      {/* ------- MÉDIATHÈQUES DU SERVEUR (administrateur) ------- */}
      {libScan.isAdmin ? (
        <Section title="Médiathèques du serveur" k="mediatheques" open={open} onToggle={toggle}>
          <Text style={styles.displayInfo}>
            Demande au serveur Jellyfin de relire ses dossiers pour trouver les nouveaux films et
            épisodes. Aucun réglage du serveur n'est modifié.
          </Text>
          <DiagButton label="Actualiser toutes les médiathèques" onPress={libScan.refreshAll} />
          {libScan.libraries.map((lib) => (
            <DiagButton
              key={lib.id}
              label={`Actualiser ${lib.name}`}
              onPress={() => libScan.refreshOne(lib)}
            />
          ))}
          {libScan.message ? (
            <Text style={[styles.displayInfo, libScan.error && styles.warn]}>{libScan.message}</Text>
          ) : null}
        </Section>
      ) : null}

      {/* ------- SAUVEGARDE ------- */}
      {Platform.OS === 'android' ? (
        <Section title="Sauvegarde" k="sauvegarde" open={open} onToggle={toggle}>
          <BackupSection />
        </Section>
      ) : null}

      {/* ------- MISE À JOUR ------- */}
      <Section title="Mise à jour" k="miseajour" open={open} onToggle={toggle}>
        <Text style={styles.displayInfo}>{buildLabel}</Text>
        {hasGithubToken ? (
          <>
            <Text style={styles.displayInfo}>Jeton GitHub enregistré.</Text>
            <DiagButton label="Effacer le jeton GitHub" onPress={confirmClearGithubToken} />
          </>
        ) : (
          <>
            <Text style={styles.displayInfo}>
              Les mises à jour fonctionnent sans jeton. Facultatif : un jeton GitHub en lecture
              seule évite la limite de requêtes de GitHub. Il reste chiffré sur ce téléphone.
            </Text>
            <Text style={styles.rowLabel}>Jeton GitHub (facultatif)</Text>
            <TextInput
              style={styles.input}
              value={tokenDraft}
              onChangeText={setTokenDraft}
              autoCapitalize="none"
              autoCorrect={false}
              // Texte visible (pas de masque) : TalkBack lit ce qui a été collé.
              accessibilityLabel="Jeton GitHub"
              placeholder="github_pat_…"
              placeholderTextColor={colors.textDim}
            />
            <DiagButton label="Enregistrer le jeton" onPress={saveGithubToken} />
          </>
        )}
        <Toggle
          label="Vérifier au lancement"
          hint="Une fois par jour au plus, annonce une nouvelle version"
          value={settings.autoCheckUpdates}
          onValueChange={(v) => update({ autoCheckUpdates: v })}
        />
        <DiagButton
          label={updateBusy === 'check' ? 'Recherche…' : 'Rechercher une mise à jour'}
          onPress={runUpdateCheck}
        />
        {updateInfo?.available ? (
          <DiagButton
            label={
              updateBusy === 'download'
                ? `Téléchargement : ${Math.round((updateProgress || 0) * 100)} %`
                : `Télécharger et installer${
                    updateInfo.asset.size ? ` (${Math.round(updateInfo.asset.size / 1e6)} Mo)` : ''
                  }`
            }
            onPress={runUpdateInstall}
          />
        ) : null}
        {updateMessage ? (
          <Text style={[styles.displayInfo, updateError && styles.warn]} accessibilityLiveRegion="polite">
            {updateMessage}
          </Text>
        ) : null}
      </Section>

      {/* ------- DIAGNOSTIC ------- */}
      <Section title="Diagnostic" k="diagnostic" open={open} onToggle={toggle}>
        <Text style={styles.displayInfo}>
          Le journal garde les derniers messages de l'application (jetons masqués), même après une
          fermeture inattendue. Partage-le pour signaler un problème.
        </Text>
        <DiagButton
          label="Partager le journal"
          a11y={`Partager le journal, ${getLogLineCount()} lignes`}
          onPress={shareLog}
        />
        <DiagButton
          label={logShown != null ? 'Masquer le journal' : 'Voir le journal'}
          onPress={() =>
            setLogShown((v) =>
              v != null ? null : getLogText().split('\n').slice(-LOG_SHOWN).join('\n') || 'Journal vide.'
            )
          }
        />
        <DiagButton label="Effacer le journal" onPress={confirmClearLog} />
        {logShown != null ? (
          <Text style={styles.logText} selectable>
            {logShown}
          </Text>
        ) : null}
      </Section>

      {/* ------- AFFICHAGE ------- */}
      <Section title="Affichage et accessibilité" k="affichage" open={open} onToggle={toggle}>
        <Text style={styles.displayInfo}>
          {Platform.OS === 'ios'
            ? `L'application suit les réglages d'iOS : thème ${
                isLight ? 'clair' : 'sombre'
              } (Réglages, Luminosité et affichage) ; taille du texte (Réglages, Accessibilité, Taille du texte) ; inversion des couleurs (Smart Invert) — les affiches ne sont pas inversées. Le zoom d'iOS fonctionne aussi par-dessus l'application.`
            : `L'application suit les réglages d'Android : thème ${
                isLight ? 'clair' : 'sombre'
              } (Paramètres, Affichage) ; taille du texte et d'affichage (Paramètres, Affichage, Taille de la police et Taille d'affichage) ; les gestes de TalkBack et le grossissement de l'écran fonctionnent par-dessus l'application.`}
        </Text>
      </Section>

      {/* ------- À PROPOS (toujours en dernier) ------- */}
      <Section title="À propos" k="apropos" open={open} onToggle={toggle}>
        <AboutSection />
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  header: { color: colors.text, fontSize: 28, fontWeight: '800', marginBottom: spacing.md },
  section: { marginBottom: spacing.sm },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: spacing.md,
    minHeight: 56,
    borderWidth: 1,
    borderColor: colors.border,
  },
  sectionHeaderOpen: { borderColor: colors.accent },
  sectionHeaderText: { color: colors.text, fontSize: 18, fontWeight: '700' },
  chevron: { color: colors.accent, fontSize: 18, fontWeight: '700' },
  sectionBody: { paddingTop: spacing.sm, paddingHorizontal: spacing.xs },
  displayInfo: { color: colors.textDim, fontSize: 14, lineHeight: 20, marginBottom: spacing.sm },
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
  accountMain: { flex: 1, marginRight: spacing.md, minHeight: 48, justifyContent: 'center' },
  removeAcc: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minHeight: 48, justifyContent: 'center' },
  removeAccText: { color: colors.danger, fontSize: 14, fontWeight: '600' },
  addAcc: { padding: spacing.md, minHeight: 48, justifyContent: 'center' },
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
  chipRowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  sectionHint: { color: colors.textDim, fontSize: 13, lineHeight: 19 },
  chip: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 48,
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  logout: {
    marginTop: spacing.lg,
    padding: spacing.md,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.danger,
    alignItems: 'center',
  },
  logoutText: { color: colors.danger, fontSize: 17, fontWeight: '700' },
  testBtn: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.accent,
    marginTop: spacing.xs,
  },
  testBtnText: { color: colors.accent, fontSize: 16, fontWeight: '700' },
  testResult: { color: colors.danger, fontSize: 14, marginTop: spacing.sm, fontWeight: '600' },
  warn: { color: colors.danger, fontSize: 14, lineHeight: 20, marginTop: spacing.sm, fontWeight: '600' },
  testOk: { color: colors.success },
  diagBtn: { marginTop: spacing.sm },
  logText: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 17,
    marginTop: spacing.md,
    fontFamily: 'monospace',
  },
});
