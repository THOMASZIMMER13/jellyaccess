import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import * as api from '../api/jellyfin';

// Libellés des segments Media Segments (constants : hors du composant).
// LABELS = texte du bouton ; NAMES = nom du segment, avec l'accord du participe
// pour l'annonce après le saut (« Introduction passée », « Générique passé »).
const SEGMENT_LABELS = {
  Intro: "Passer l'introduction",
  Outro: 'Passer le générique',
  Recap: 'Passer le résumé',
  Preview: "Passer l'aperçu",
};
const SEGMENT_NAMES = {
  Intro: { name: 'Introduction', skipped: 'Introduction passée' },
  Outro: { name: 'Générique', skipped: 'Générique passé' },
  Recap: { name: 'Résumé', skipped: 'Résumé passé' },
  Preview: { name: 'Aperçu', skipped: 'Aperçu passé' },
};
const SEGMENT_FALLBACK = { name: 'Segment', skipped: 'Segment passé' };

/**
 * Intro / générique / résumé (Media Segments de Jellyfin), sorti de
 * PlayerScreen sans changement de comportement :
 *  - `updateSegmentAt(t)` : appelé par l'écouteur de temps de l'écran ; l'état
 *    ne change qu'à l'entrée ou à la sortie d'un segment ;
 *  - annonce du segment dès qu'on y entre ;
 *  - `skipSegment()` : saut à la fin du segment en cours.
 * `announcedSegmentRef` est remis à zéro par l'écran à chaque nouvel épisode.
 */
export function useMediaSegments(player, segments) {
  const [activeSegment, setActiveSegment] = useState(null);
  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;
  const announcedSegmentRef = useRef(null);

  const updateSegmentAt = useCallback((t) => {
    const seg =
      segmentsRef.current.find((s) => {
        const start = (s.StartTicks || 0) / api.TICKS_PER_SECOND;
        const end = (s.EndTicks || 0) / api.TICKS_PER_SECOND;
        return t >= start && t < end - 0.5;
      }) || null;
    setActiveSegment((prev) => (prev === seg ? prev : seg));
  }, []);

  // Nouvel épisode (segments remplacés) : plus de segment en cours.
  useEffect(() => {
    setActiveSegment(null);
  }, [segments]);

  // Annonce le segment dès qu'on y entre, pour que le bouton soit repéré sans le chercher.
  useEffect(() => {
    if (!activeSegment) {
      announcedSegmentRef.current = null;
      return;
    }
    const key = `${activeSegment.Type}-${activeSegment.StartTicks}`;
    if (announcedSegmentRef.current !== key) {
      announcedSegmentRef.current = key;
      const seg = SEGMENT_NAMES[activeSegment.Type] || SEGMENT_FALLBACK;
      const label = SEGMENT_LABELS[activeSegment.Type] || 'Passer ce segment';
      AccessibilityInfo.announceForAccessibility(`${seg.name} en cours, bouton ${label} disponible`);
    }
  }, [activeSegment]);

  // Le segment en cours (`activeSegment`) est tenu à jour par l'écouteur de temps.
  function skipSegment() {
    if (!activeSegment) return;
    const end = (activeSegment.EndTicks || 0) / api.TICKS_PER_SECOND;
    try {
      player.currentTime = end;
    } catch {}
    AccessibilityInfo.announceForAccessibility(
      (SEGMENT_NAMES[activeSegment.Type] || SEGMENT_FALLBACK).skipped
    );
  }

  const segmentLabel = (activeSegment && SEGMENT_LABELS[activeSegment.Type]) || 'Passer ce segment';

  return { activeSegment, segmentLabel, updateSegmentAt, skipSegment, announcedSegmentRef };
}
