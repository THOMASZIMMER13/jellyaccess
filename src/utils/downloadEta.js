/**
 * Temps restant des téléchargements, estimé d'après la progression des 45
 * dernières secondes. Rien n'est donné tant que la mesure est trop courte, ou
 * que le serveur ne dit pas la taille (fichier converti à la volée).
 */
const WINDOW_MS = 45000;
const MIN_SPAN_MS = 8000;

export function createEta() {
  const samples = new Map(); // id → [{ v, at }]
  return {
    /** Nouvelle progression (0..1) ; négative = inconnue ou en attente. */
    update(id, v, now = Date.now()) {
      if (!(v >= 0)) {
        samples.delete(id);
        return;
      }
      const list = samples.get(id) || [];
      // Progression qui recule : nouvel essai, la mesure repart de zéro.
      if (list.length && v < list[list.length - 1].v) list.length = 0;
      list.push({ v, at: now });
      while (list.length > 2 && now - list[0].at > WINDOW_MS) list.shift();
      samples.set(id, list);
    },
    remove(id) {
      samples.delete(id);
    },
    /** Part du fichier reçue par seconde ; 0 si inconnue. */
    rate(id, now = Date.now()) {
      const list = samples.get(id);
      if (!list || list.length < 2) return 0;
      // Jusqu'à MAINTENANT : un téléchargement figé voit sa vitesse baisser.
      const span = now - list[0].at;
      if (span < MIN_SPAN_MS) return 0;
      return ((list[list.length - 1].v - list[0].v) / span) * 1000;
    },
  };
}

/**
 * Secondes restantes pour un groupe : `values` = progression de chaque fichier
 * (négative : pas commencé), `rates` = leurs vitesses. Les fichiers en attente
 * sont supposés de la même taille que ceux en cours (épisodes d'une série).
 * 0 si on ne sait pas.
 */
export function secondsLeft(values, rates) {
  const speed = rates.reduce((s, r) => s + r, 0);
  if (!(speed > 0)) return 0;
  return values.reduce((s, v) => s + (v >= 0 ? 1 - v : 1), 0) / speed;
}

/**
 * « encore 4 minutes », '' si inconnu. Arrondi large au-delà de 10 minutes : le
 * texte lu ne change pas sans arrêt.
 */
export function etaText(sec) {
  if (!(sec > 0) || sec > 24 * 3600) return '';
  if (sec < 60) return 'encore moins d’une minute';
  const raw = Math.ceil(sec / 60);
  const min = raw <= 10 ? raw : Math.ceil(raw / 5) * 5;
  if (min < 60) return `encore ${min} minute${min > 1 ? 's' : ''}`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `encore ${h} heure${h > 1 ? 's' : ''}${m ? ` ${m}` : ''}`;
}
