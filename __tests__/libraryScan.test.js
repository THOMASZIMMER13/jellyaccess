import { nextAnnouncement, watchScan } from '../src/utils/libraryScan';

// Horloge factice : chaque attente fait avancer le temps, sans délai réel.
function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
  };
}

// Réponses successives du serveur (la dernière se répète).
function polls(...states) {
  let i = 0;
  return jest.fn(async () => {
    const s = states[Math.min(i, states.length - 1)];
    i += 1;
    if (s instanceof Error) throw s;
    return s;
  });
}

describe('nextAnnouncement', () => {
  test('annonce chaque palier de 25 % une seule fois', () => {
    expect(nextAnnouncement(10, 0)).toBeNull();
    expect(nextAnnouncement(27.4, 0)).toBe(25);
    expect(nextAnnouncement(40, 25)).toBeNull();
    expect(nextAnnouncement(80, 25)).toBe(75);
  });

  test('jamais 100 % ni une valeur invalide', () => {
    expect(nextAnnouncement(100, 75)).toBeNull();
    expect(nextAnnouncement(null, 0)).toBeNull();
    expect(nextAnnouncement(NaN, 0)).toBeNull();
  });
});

describe('watchScan', () => {
  test('attend le démarrage, suit la progression puis signale la fin', async () => {
    const clock = fakeClock();
    const onProgress = jest.fn();
    const onDone = jest.fn();
    const poll = polls(
      { running: false, progress: null }, // pas encore démarré : ce n'est pas la fin
      { running: true, progress: 10 },
      { running: true, progress: 10 },
      { running: true, progress: 86 },
      { running: false, progress: null }
    );
    const { done } = watchScan({ poll, onProgress, onDone, ...clock });
    await expect(done).resolves.toBe('finished');
    expect(onProgress.mock.calls.map((c) => c[0])).toEqual([10, 86]);
    expect(onDone).toHaveBeenCalledWith('finished');
  });

  test('actualisation jamais vue en cours : terminée après le délai de grâce', async () => {
    const clock = fakeClock();
    const poll = polls({ running: false, progress: null });
    const { done } = watchScan({ poll, graceMs: 9000, pollMs: 3000, ...clock });
    await expect(done).resolves.toBe('finished');
    expect(poll).toHaveBeenCalledTimes(3);
  });

  test('serveur injoignable plusieurs fois de suite : suivi abandonné', async () => {
    const clock = fakeClock();
    const onDone = jest.fn();
    const poll = polls({ running: true, progress: 5 }, new Error('réseau'));
    const { done } = watchScan({ poll, onDone, maxErrors: 3, ...clock });
    await expect(done).resolves.toBe('error');
    expect(onDone).toHaveBeenCalledWith('error');
  });

  test('une erreur isolée ne coupe pas le suivi', async () => {
    const clock = fakeClock();
    const poll = polls(
      { running: true, progress: 5 },
      new Error('réseau'),
      { running: true, progress: 50 },
      { running: false, progress: null }
    );
    const { done } = watchScan({ poll, ...clock });
    await expect(done).resolves.toBe('finished');
  });

  test('suivi trop long : arrêt', async () => {
    const clock = fakeClock();
    const poll = polls({ running: true, progress: 1 });
    const { done } = watchScan({ poll, maxMs: 30000, pollMs: 3000, ...clock });
    await expect(done).resolves.toBe('timeout');
  });

  test('stop() : plus aucun signal', async () => {
    const clock = fakeClock();
    const onDone = jest.fn();
    const poll = polls({ running: true, progress: 1 });
    const w = watchScan({ poll, onDone, ...clock });
    w.stop();
    await expect(w.done).resolves.toBe('stopped');
    expect(onDone).not.toHaveBeenCalled();
  });
});
