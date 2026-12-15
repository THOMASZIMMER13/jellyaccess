// Suivi d'une actualisation des médiathèques Jellyfin (Réglages).
//
// Le serveur ne prévient pas la fin d'une actualisation : on l'interroge à
// intervalle régulier. `poll()` renvoie { running, progress } :
//  - toutes les médiathèques : tâche « Analyser la médiathèque » ;
//  - une seule : état de la médiathèque (RefreshStatus / RefreshProgress).
// Le serveur met une à deux secondes à passer « en cours » après la demande :
// la fin n'est donc retenue qu'après l'avoir vu en cours, ou si rien n'a
// démarré au bout de `graceMs` (actualisation quasi instantanée).

export const POLL_MS = 3000;
export const START_GRACE_MS = 15000;
export const MAX_WATCH_MS = 2 * 60 * 60 * 1000; // au-delà, on arrête de suivre
export const MAX_POLL_ERRORS = 3; // erreurs d'affilée avant d'abandonner le suivi

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Palier à annoncer (25, 50, 75) si `pct` en franchit un nouveau depuis
 * `lastStep`, sinon null. 100 % n'est jamais annoncé : la fin l'est.
 */
export function nextAnnouncement(pct, lastStep = 0, step = 25) {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return null;
  const reached = Math.floor(pct / step) * step;
  if (reached <= 0 || reached >= 100 || reached <= lastStep) return null;
  return reached;
}

/**
 * Suit une actualisation jusqu'à sa fin. `onProgress(pct)` à chaque nouveau
 * pourcentage ; `onDone(reason)` à la fin : 'finished', 'timeout' (suivi trop
 * long) ou 'error' (serveur injoignable plusieurs fois de suite). Rien n'est
 * signalé après `stop()`. Renvoie { stop, done } (`done` : promesse du motif).
 */
export function watchScan({
  poll,
  onProgress,
  onDone,
  pollMs = POLL_MS,
  graceMs = START_GRACE_MS,
  maxMs = MAX_WATCH_MS,
  maxErrors = MAX_POLL_ERRORS,
  sleep = defaultSleep,
  now = Date.now,
}) {
  let stopped = false;
  const done = (async () => {
    const t0 = now();
    let seenRunning = false;
    let errors = 0;
    let lastPct = null;
    for (;;) {
      await sleep(pollMs);
      if (stopped) return 'stopped';
      let st;
      try {
        st = await poll();
        errors = 0;
      } catch {
        errors += 1;
        if (errors >= maxErrors) return 'error';
        continue;
      }
      if (stopped) return 'stopped';
      if (st?.running) {
        seenRunning = true;
        if (typeof st.progress === 'number' && st.progress !== lastPct) {
          lastPct = st.progress;
          onProgress?.(st.progress);
        }
      } else if (seenRunning || now() - t0 >= graceMs) {
        return 'finished';
      }
      if (now() - t0 >= maxMs) return 'timeout';
    }
  })().then((reason) => {
    if (reason !== 'stopped') onDone?.(reason);
    return reason;
  });
  return {
    stop: () => {
      stopped = true;
    },
    done,
  };
}
