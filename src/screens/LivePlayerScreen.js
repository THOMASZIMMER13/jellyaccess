import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, AccessibilityInfo, Alert } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useEvent } from 'expo';
import { useLiveTV } from '../context/LiveTVContext';
import { useSettings } from '../context/SettingsContext';
import { usePrompt } from '../context/PromptContext';
import { useA11yFocus } from '../hooks/useA11yFocus';
import { usePictureInPictureLifecycle } from '../hooks/usePictureInPictureLifecycle';
import AirPlayRow from '../components/AirPlayRow';
import { configureBackgroundPlayback } from '../utils/mediaUtils';
import { tapFeedback } from '../utils/haptics';
import * as recorder from '../api/recorder';
import { colors, spacing, ui } from '../theme';

const REC_DURATIONS = [30, 60, 90, 120, 180];

export default function LivePlayerScreen({ route, navigation }) {
  const { channels } = useLiveTV();
  const { settings } = useSettings();
  const prompt = usePrompt();
  // Pas de useKeepAwake : expo-video garde l'écran allumé PENDANT la lecture
  // (keepScreenOnWhilePlaying, vrai par défaut) ; en pause, l'écran peut s'éteindre.
  const [index, setIndex] = useState(route.params?.index || 0);
  const channel = channels[index];
  const [loadError, setLoadError] = useState(null);
  const titleRef = useA11yFocus();
  const configuredRef = useRef(false);

  // Source mémorisée : un nouvel objet à chaque rendu relancerait les effets.
  const source = useMemo(
    () =>
      channel
        ? {
            uri: channel.url,
            // User-Agent imposé par la playlist (#EXTVLCOPT:http-user-agent) :
            // certaines chaînes refusent le flux sans lui (déjà transmis au
            // service d'enregistrement, désormais aussi au lecteur).
            ...(channel.userAgent ? { headers: { 'User-Agent': channel.userAgent } } : {}),
            metadata: { title: channel.name, artist: channel.group || 'TV en direct' },
          }
        : null,
    [channel]
  );
  const player = useVideoPlayer(source);

  // PiP : même cycle de vie que les autres lecteurs (pas de fenêtre fantôme en
  // quittant l'écran, pause quand on ferme la fenêtre PiP).
  const pip = usePictureInPictureLifecycle(player);

  // Nouvelle chaîne : réglages et lecture à réappliquer.
  useEffect(() => {
    configuredRef.current = false;
  }, [source]);

  useEffect(() => {
    if (!player || !source || configuredRef.current) return;
    configuredRef.current = true;
    configureBackgroundPlayback(player);
    try {
      player.play();
    } catch {
      // Lecteur pas encore prêt : l'erreur éventuelle est annoncée via le statut.
    }
  }, [player, source]);

  const { status } = useEvent(player, 'statusChange', { status: player?.status });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player?.playing });

  useEffect(() => {
    if (status === 'error') {
      setLoadError('Cette chaîne est injoignable ou dans un format illisible.');
      AccessibilityInfo.announceForAccessibility('Chaîne injoignable');
    } else if (status === 'readyToPlay') {
      setLoadError(null);
    }
  }, [status]);

  function togglePlay() {
    if (player.playing) {
      player.pause();
      AccessibilityInfo.announceForAccessibility('Pause');
    } else {
      player.play();
      AccessibilityInfo.announceForAccessibility('Lecture');
    }
  }

  function goTo(next) {
    if (!channels.length) return;
    const i = (next + channels.length) % channels.length;
    setIndex(i);
    setLoadError(null);
    AccessibilityInfo.announceForAccessibility(channels[i].name);
  }

  // Enregistrement de la chaîne en cours sur le NAS, pour une durée au choix.
  async function doRecord(minutes) {
    // Vérification commune (adresse locale OU distante + jeton) : une
    // configuration avec seulement l'adresse distante est acceptée.
    if (!recorder.isRecorderConfigured(settings)) {
      Alert.alert('Service non configuré', recorder.RECORDER_NOT_CONFIGURED_MESSAGE);
      return;
    }
    try {
      await recorder.record(settings, {
        channelUrl: channel.url,
        name: channel.name,
        durationSec: minutes * 60,
        userAgent: channel.userAgent,
      });
      // L'alerte est lue par TalkBack : pas d'annonce en plus (doublon).
      Alert.alert(
        'Enregistrement lancé',
        `${channel.name} : enregistrement de ${minutes} minutes lancé, il apparaîtra dans ta bibliothèque Films.`
      );
    } catch (e) {
      Alert.alert('Enregistrement impossible', e.message || 'Service injoignable.');
    }
  }

  async function customDuration() {
    const val = await prompt({
      title: 'Durée personnalisée',
      message: 'Nombre de minutes',
      keyboardType: 'number-pad',
    });
    if (val == null) return;
    const m = parseInt(String(val).replace(/[^0-9]/g, ''), 10);
    if (!m || m < 1) return Alert.alert('Durée invalide', 'Saisis un nombre de minutes.');
    doRecord(m);
  }

  function promptRecord() {
    const opts = REC_DURATIONS.map((m) => ({
      text: `${m} min`,
      onPress: () => doRecord(m),
    }));
    Alert.alert('Enregistrer cette chaîne', 'Durée de l’enregistrement ?', [
      ...opts,
      { text: 'Durée personnalisée…', onPress: customDuration },
      { text: 'Annuler', style: 'cancel' },
    ]);
  }

  if (!channel) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>Chaîne introuvable.</Text>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <VideoView
        style={styles.video}
        player={player}
        allowsFullscreen
        allowsPictureInPicture
        startsPictureInPictureAutomatically={pip.autoEnter}
        onPictureInPictureStop={pip.onPictureInPictureStop}
        nativeControls={false}
        accessible={true}
        accessibilityLabel={`Vidéo en direct : ${channel.name}`}
      />

      <Text ref={titleRef} style={styles.title} accessibilityRole="header">
        {channel.name}
      </Text>
      <Text style={styles.sub}>{channel.group || 'TV en direct'} · En direct</Text>

      {loadError ? (
        // Erreur annoncée quand elle survient : pas de liveRegion (doublon).
        <Text style={styles.errorText}>{loadError}</Text>
      ) : status !== 'readyToPlay' ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingText} accessibilityLiveRegion="polite">Connexion à la chaîne…</Text>
        </View>
      ) : null}

      <View style={styles.controls}>
        <Pressable
          style={({ pressed }) => [styles.ctrl, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            goTo(index - 1);
          }}
          android_ripple={ui.ripple}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Chaîne précédente"
        >
          <Text style={styles.ctrlText} accessible={false}>Précédente</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.ctrl, styles.ctrlMain, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            togglePlay();
          }}
          android_ripple={ui.rippleDark}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={isPlaying ? 'Mettre en pause' : 'Lecture'}
          accessibilityHint={isPlaying ? 'La chaîne est en cours de lecture' : 'La chaîne est en pause'}
        >
          <Text style={styles.ctrlMainText} accessible={false}>{isPlaying ? 'Pause' : 'Lire'}</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.ctrl, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            goTo(index + 1);
          }}
          android_ripple={ui.ripple}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Chaîne suivante"
        >
          <Text style={styles.ctrlText} accessible={false}>Suivante</Text>
        </Pressable>
      </View>

      <Pressable
        style={({ pressed }) => [styles.recordBtn, pressed && ui.pressed]}
        onPress={() => {
          tapFeedback();
          promptRecord();
        }}
        android_ripple={ui.rippleDark}
        hitSlop={ui.hitSlop}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel={`Enregistrer ${channel.name}`}
        accessibilityHint="Choisir une durée ; l'enregistrement se fait sur le NAS"
      >
        <Text style={styles.recordBtnText} accessible={false}>⏺  Enregistrer cette chaîne</Text>
      </Pressable>

      <AirPlayRow player={player} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  video: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000', borderRadius: 12 },
  title: { color: colors.text, fontSize: 22, fontWeight: '800', marginTop: spacing.lg },
  sub: { color: colors.textDim, fontSize: 15, marginTop: 2 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  loadingText: { color: colors.textDim, fontSize: 15 },
  errorText: { color: colors.danger, fontSize: 16, marginTop: spacing.md, lineHeight: 22 },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: spacing.lg, gap: spacing.md },
  ctrl: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 56,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  ctrlText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  ctrlMain: { backgroundColor: colors.accent, borderColor: colors.accent, minWidth: 90, alignItems: 'center' },
  ctrlMainText: { color: colors.onAccent, fontSize: 18, fontWeight: '800' },
  recordBtn: {
    backgroundColor: colors.danger,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    marginTop: spacing.lg,
    minHeight: 52,
    justifyContent: 'center',
  },
  recordBtnText: { color: colors.onDanger, fontSize: 17, fontWeight: '700' },
});
