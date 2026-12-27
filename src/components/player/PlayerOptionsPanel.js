import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { shortTime, trackName } from '../../utils/mediaUtils';
import { selectionFeedback, tapFeedback } from '../../utils/haptics';
import { sleepLabel, sleepMinutesLeft } from '../../hooks/useSleepTimer';
import { TICKS_PER_SECOND } from '../../api/jellyfin';
import { colors, spacing, ui } from '../../theme';

const SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0];
const SLEEP_OPTIONS = [0, 'end', 15, 30, 45, 60];
// Le fond du lecteur est toujours sombre, même en thème clair : texte clair fixe.
const ON_DARK = '#f5f6fa';

// Titres des menus, lus à l'ouverture.
const MENU_TITLES = {
  sleep: 'Minuteur de sommeil',
  audio: 'Piste audio',
  subs: 'Sous-titres',
  speed: 'Vitesse de lecture',
  chapters: 'Chapitres',
};

// Bouton de la rangée du bas. `expanded` seulement pour ceux qui ouvrent un menu.
function BarButton({ innerRef, label, a11y, open, onPress }) {
  return (
    <Pressable
      ref={innerRef}
      style={({ pressed }) => [styles.barBtn, open && styles.barBtnOpen, pressed && ui.pressed]}
      onPress={() => {
        tapFeedback();
        onPress();
      }}
      android_ripple={ui.ripple}
      hitSlop={ui.hitSlop}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={open == null ? undefined : { expanded: open }}
    >
      <Text style={styles.barText} accessible={false} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

// Minuteur : le temps restant est recalculé toutes les 15 s tant qu'il tourne.
function SleepButton({ innerRef, sleep, open, onPress }) {
  const [, refresh] = useState(0);
  useEffect(() => {
    if (sleep.mode !== 'time') return undefined;
    const t = setInterval(() => refresh((n) => n + 1), 15000);
    return () => clearInterval(t);
  }, [sleep]);
  const short =
    sleep.mode === 'time'
      ? `Minuteur : ${sleepMinutesLeft(sleep)} min`
      : sleep.mode === 'end'
        ? 'Minuteur : fin'
        : 'Minuteur';
  return (
    <BarButton innerRef={innerRef} label={short} a11y={sleepLabel(sleep)} open={open} onPress={onPress} />
  );
}

/**
 * Rangée du bas du lecteur : Minuteur, Revenir au début, Piste audio,
 * Sous-titres, Vitesse, Chapitres. Les trois qui dépendent de la vidéo sont
 * masqués quand elle n'en a pas. `buttonRefs` : pour y ramener le focus du
 * lecteur d'écran à la fermeture d'un menu.
 */
export function PlayerOptionsBar({
  panel,
  setPanel,
  buttonRefs,
  sleep,
  onRestart,
  hasAudioChoice,
  hasSubtitles,
  playbackSpeed,
  chapterCount,
}) {
  const toggle = (key) => () => setPanel((p) => (p === key ? null : key));
  const ref = (key) => (el) => {
    buttonRefs.current[key] = el;
  };
  return (
    <View style={styles.bar}>
      <SleepButton innerRef={ref('sleep')} sleep={sleep} open={panel === 'sleep'} onPress={toggle('sleep')} />
      <BarButton label="Début" a11y="Revenir au début" onPress={onRestart} />
      {hasAudioChoice ? (
        <BarButton
          innerRef={ref('audio')}
          label="Audio"
          a11y="Piste audio"
          open={panel === 'audio'}
          onPress={toggle('audio')}
        />
      ) : null}
      {hasSubtitles ? (
        <BarButton
          innerRef={ref('subs')}
          label="Sous-titres"
          a11y="Sous-titres"
          open={panel === 'subs'}
          onPress={toggle('subs')}
        />
      ) : null}
      <BarButton
        innerRef={ref('speed')}
        label={`Vitesse ${playbackSpeed}×`}
        a11y={`Vitesse de lecture, actuellement ${playbackSpeed} fois`}
        open={panel === 'speed'}
        onPress={toggle('speed')}
      />
      {chapterCount > 1 ? (
        <BarButton
          innerRef={ref('chapters')}
          label="Chapitres"
          a11y={`Chapitres, ${chapterCount} chapitres`}
          open={panel === 'chapters'}
          onPress={toggle('chapters')}
        />
      ) : null}
    </View>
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
      accessibilityState={selected == null ? undefined : { selected }}
    >
      <Text style={[styles.chipText, selected && styles.chipTextActive]} accessible={false}>
        {label}
      </Text>
    </Pressable>
  );
}

const sleepText = (v) => (v === 0 ? 'Désactivé' : v === 'end' ? "Fin de l'épisode" : `${v} min`);
const sleepA11y = (v) =>
  v === 0 ? 'Désactivé' : v === 'end' ? "À la fin de l'épisode" : `${v} minutes`;
function sleepSelected(sleep, v) {
  if (v === 0) return sleep.mode === 'off';
  if (v === 'end') return sleep.mode === 'end';
  return sleep.mode === 'time' && sleep.minutes === v;
}

/**
 * Menu ouvert depuis la rangée du bas : il prend la place de la partie centrale,
 * la rangée du bas ne bouge pas. La logique reste dans PlayerScreen.
 */
export function PlayerOptionsMenu({
  panel,
  onClose,
  titleRef,
  isEpisode,
  sleep,
  onStartSleep,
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
  onChapterPrev,
  onChapterNext,
}) {
  const pick = (fn) => () => {
    fn();
    onClose();
  };
  return (
    <View>
      <Text ref={titleRef} style={styles.menuTitle} accessibilityRole="header">
        {MENU_TITLES[panel]}
      </Text>
      <View style={styles.menuRow}>
        {panel === 'sleep'
          ? SLEEP_OPTIONS.filter((v) => v !== 'end' || isEpisode).map((v) => (
              <Chip
                key={v}
                label={sleepText(v)}
                a11y={sleepA11y(v)}
                selected={sleepSelected(sleep, v)}
                onPress={pick(() => onStartSleep(v))}
              />
            ))
          : null}
        {panel === 'speed'
          ? SPEEDS.map((r) => (
              <Chip
                key={r}
                label={`${r}×`}
                a11y={`Vitesse ${r} fois`}
                selected={playbackSpeed === r}
                onPress={pick(() => onSetSpeed(r))}
              />
            ))
          : null}
        {panel === 'audio'
          ? audioTracks.map((t, i) => (
              <Chip
                key={t.id}
                label={trackName(t, i)}
                a11y={`Piste audio ${trackName(t, i)}`}
                selected={currentAudioId === t.id}
                onPress={pick(() => onPickAudio(t))}
              />
            ))
          : null}
        {panel === 'subs' ? (
          <>
            <Chip
              label="Aucun"
              a11y="Désactiver les sous-titres"
              selected={currentSubId == null}
              onPress={pick(() => onPickSubtitle(null))}
            />
            {subtitleTracks.map((t, i) => (
              <Chip
                key={t.id}
                label={trackName(t, i)}
                a11y={`Sous-titres ${trackName(t, i)}`}
                selected={currentSubId === t.id}
                onPress={pick(() => onPickSubtitle(t))}
              />
            ))}
          </>
        ) : null}
        {panel === 'chapters' ? (
          <>
            {/* Ces deux-là laissent le menu ouvert : on peut avancer de plusieurs. */}
            <Chip label="Chapitre précédent" a11y="Chapitre précédent" onPress={onChapterPrev} />
            <Chip label="Chapitre suivant" a11y="Chapitre suivant" onPress={onChapterNext} />
            {chapters.map((ch, idx) => {
              const name = ch.Name || `Chapitre ${idx + 1}`;
              const at = shortTime((ch.StartPositionTicks || 0) / TICKS_PER_SECOND);
              return (
                <Chip
                  key={idx}
                  label={`${name} — ${at}`}
                  a11y={`${name}, à ${at}`}
                  onPress={pick(() => onJumpToChapter(ch))}
                />
              );
            })}
          </>
        ) : null}
        <Chip label="Fermer le menu" a11y="Fermer le menu" onPress={onClose} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  barBtn: {
    flexGrow: 1,
    flexBasis: 0,
    minWidth: 104,
    minHeight: 48,
    paddingHorizontal: spacing.sm,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ui.glass,
    borderWidth: 1,
    borderColor: ui.glassBorder,
    overflow: 'hidden',
    ...ui.shadow,
  },
  barBtnOpen: { borderColor: colors.accent },
  barText: { color: ON_DARK, fontSize: 14, fontWeight: '700' },
  menuTitle: { color: ON_DARK, fontSize: 18, fontWeight: '800', textAlign: 'center' },
  menuRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  chip: {
    backgroundColor: ui.glass,
    borderRadius: 24,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderWidth: 1,
    borderColor: ui.glassBorder,
    minHeight: 48,
    justifyContent: 'center',
    overflow: 'hidden',
    ...ui.shadow,
  },
  chipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: ON_DARK, fontSize: 15, fontWeight: '600' },
  chipTextActive: { color: colors.onAccent },
});
