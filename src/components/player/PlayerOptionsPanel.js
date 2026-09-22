import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { shortTime } from '../../utils/mediaUtils';
import { selectionFeedback } from '../../utils/haptics';
import { TICKS_PER_SECOND } from '../../api/jellyfin';
import { colors, spacing, ui } from '../../theme';

const SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0];
const SLEEP_OPTIONS = [0, 15, 30, 45, 60];

// Bouton d'ouverture d'une section d'options (accordéon).
function OptionButton({ label, a11y, open, onToggle }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.optionBtn, open && styles.optionBtnOpen, pressed && ui.pressed]}
      onPress={onToggle}
      android_ripple={ui.ripple}
      hitSlop={ui.hitSlop}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ expanded: open }}
    >
      <Text style={styles.optionBtnText} accessible={false}>{label}</Text>
    </Pressable>
  );
}

// Puce sélectionnable (vitesse, piste, minuteur…) — retour haptique à la sélection.
function Chip({ label, a11y, selected, onPress }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.chip, selected && styles.chipActive, pressed && ui.pressed]}
      onPress={() => {
        selectionFeedback();
        onPress();
      }}
      android_ripple={ui.ripple}
      hitSlop={ui.hitSlop}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ selected }}
    >
      <Text style={[styles.chipText, selected && styles.chipTextActive]} accessible={false}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * Panneau d'options du lecteur (présentation pure) : un seul accordéon déplié à
 * la fois. La logique (sélection de piste, vitesse, minuteur…) reste dans
 * PlayerScreen et est passée via les callbacks.
 */
export default function PlayerOptionsPanel({
  panel,
  setPanel,
  playbackSpeed,
  onSetSpeed,
  audioTracks,
  currentAudioId,
  onPickAudio,
  subtitleTracks,
  currentSubId,
  onPickSubtitle,
  chapters,
  onJumpToChapter,
  sleepMinutes,
  onStartSleep,
}) {
  const toggle = (key) => setPanel((p) => (p === key ? null : key));
  return (
    <>
      <OptionButton
        label={`Vitesse : ${playbackSpeed}×`}
        a11y={`Vitesse de lecture, actuellement ${playbackSpeed} fois`}
        open={panel === 'speed'}
        onToggle={() => toggle('speed')}
      />
      {panel === 'speed' ? (
        <View style={styles.speedRow}>
          {SPEEDS.map((r) => (
            <Chip
              key={r}
              label={`${r}×`}
              a11y={`Vitesse ${r} fois`}
              selected={playbackSpeed === r}
              onPress={() => {
                onSetSpeed(r);
                setPanel(null);
              }}
            />
          ))}
        </View>
      ) : null}

      {audioTracks.length > 1 ? (
        <>
          <OptionButton
            label="Piste audio"
            a11y="Choisir la piste audio"
            open={panel === 'audio'}
            onToggle={() => toggle('audio')}
          />
          {panel === 'audio' ? (
            <View style={styles.speedRow}>
              {audioTracks.map((t) => (
                <Chip
                  key={t.id}
                  label={t.label || t.language || 'Piste'}
                  a11y={`Piste audio ${t.label || t.language}`}
                  selected={currentAudioId === t.id}
                  onPress={() => onPickAudio(t)}
                />
              ))}
            </View>
          ) : null}
        </>
      ) : null}

      {subtitleTracks.length > 0 ? (
        <>
          <OptionButton
            label="Sous-titres"
            a11y="Choisir les sous-titres"
            open={panel === 'subs'}
            onToggle={() => toggle('subs')}
          />
          {panel === 'subs' ? (
            <View style={styles.speedRow}>
              <Chip
                label="Aucun"
                a11y="Désactiver les sous-titres"
                selected={currentSubId == null}
                onPress={() => onPickSubtitle(null)}
              />
              {subtitleTracks.map((t) => (
                <Chip
                  key={t.id}
                  label={t.label || t.language || 'Sous-titre'}
                  a11y={`Sous-titres ${t.label || t.language}`}
                  selected={currentSubId === t.id}
                  onPress={() => onPickSubtitle(t)}
                />
              ))}
            </View>
          ) : null}
        </>
      ) : null}

      {chapters.length > 1 ? (
        <>
          <OptionButton
            label="Aller à un chapitre"
            a11y={`Aller à un chapitre, ${chapters.length} chapitres`}
            open={panel === 'chapters'}
            onToggle={() => toggle('chapters')}
          />
          {panel === 'chapters'
            ? chapters.map((ch, idx) => (
                <Pressable
                  key={idx}
                  style={({ pressed }) => [styles.chapterRow, pressed && ui.pressed]}
                  onPress={() => {
                    selectionFeedback();
                    onJumpToChapter(ch);
                  }}
                  android_ripple={ui.ripple}
                  hitSlop={ui.hitSlop}
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel={`${ch.Name || `Chapitre ${idx + 1}`}, à ${shortTime(
                    (ch.StartPositionTicks || 0) / TICKS_PER_SECOND
                  )}`}
                >
                  <Text style={styles.chapterText} accessible={false}>
                    {ch.Name || `Chapitre ${idx + 1}`} — {shortTime(
                      (ch.StartPositionTicks || 0) / TICKS_PER_SECOND
                    )}
                  </Text>
                </Pressable>
              ))
            : null}
        </>
      ) : null}

      <OptionButton
        label="Minuteur de sommeil"
        a11y={sleepMinutes > 0 ? `Minuteur, ${sleepMinutes} minutes` : 'Minuteur de sommeil, désactivé'}
        open={panel === 'sleep'}
        onToggle={() => toggle('sleep')}
      />
      {panel === 'sleep' ? (
        <View style={styles.speedRow}>
          {SLEEP_OPTIONS.map((m) => (
            <Chip
              key={m}
              label={m === 0 ? 'Off' : `${m}min`}
              a11y={m === 0 ? 'Minuteur désactivé' : `Minuteur ${m} minutes`}
              selected={sleepMinutes === m}
              onPress={() => onStartSleep(m)}
            />
          ))}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  optionBtn: {
    backgroundColor: ui.glass,
    borderRadius: 26,
    padding: spacing.md,
    alignItems: 'center',
    marginTop: spacing.md,
    minHeight: 52,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: ui.glassBorder,
    overflow: 'hidden',
    ...ui.shadow,
  },
  optionBtnOpen: { borderColor: colors.accent },
  optionBtnText: { color: colors.text, fontSize: 16, fontWeight: '700' },
  speedRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  chip: {
    backgroundColor: ui.glass,
    borderRadius: 22,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: ui.glassBorder,
    minHeight: 48,
    justifyContent: 'center',
    overflow: 'hidden',
    ...ui.shadow,
  },
  chipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  chipTextActive: { color: colors.onAccent },
  chapterRow: {
    backgroundColor: ui.glass,
    borderRadius: 14,
    padding: spacing.md,
    marginTop: spacing.xs,
    borderWidth: 1,
    borderColor: ui.glassBorder,
    minHeight: 48,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  chapterText: { color: colors.text, fontSize: 15 },
});
