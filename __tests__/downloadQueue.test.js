import {
  pickNext,
  isRetryable,
  rebase,
  clampParallel,
  isStaleActive,
  START_SPACING_MS,
} from '../src/utils/downloadQueue';

const job = (id, extra = {}) => ({ id, ...extra });

describe('pickNext', () => {
  it('file vide ou places prises : rien', () => {
    expect(pickNext([], { running: 0, limit: 2, now: 1e6 })).toEqual({});
    expect(pickNext([job('a')], { running: 2, limit: 2, now: 1e6 })).toEqual({});
  });
  it('place libre : le premier prêt démarre', () => {
    expect(pickNext([job('a'), job('b')], { running: 1, limit: 2, now: 1e6, lastStart: 0 })).toEqual({
      index: 0,
    });
  });
  it('démarrages espacés de 3 s', () => {
    const now = 1e6;
    expect(pickNext([job('a')], { running: 0, limit: 2, now, lastStart: now - 1000 })).toEqual({
      wait: START_SPACING_MS - 1000,
    });
  });
  it('nouvel essai : attend son heure, les autres passent devant', () => {
    const now = 1e6;
    const q = [job('a', { notBefore: now + 20000 }), job('b')];
    expect(pickNext(q, { running: 0, limit: 1, now })).toEqual({ index: 1 });
    expect(pickNext([q[0]], { running: 0, limit: 1, now })).toEqual({ wait: 20000 });
  });
  it('travail d’un autre compte (pas de jeton) : ignoré', () => {
    const q = [job('a', { other: true }), job('b')];
    expect(pickNext(q, { running: 0, limit: 1, now: 1e6, canStart: (j) => !j.other })).toEqual({ index: 1 });
    expect(pickNext([q[0]], { running: 0, limit: 1, now: 1e6, canStart: (j) => !j.other })).toEqual({});
  });
});

describe('isRetryable', () => {
  it('erreur du serveur et coupure réseau : oui', () => {
    expect(isRetryable(500)).toBe(true);
    expect(isRetryable(503)).toBe(true);
    expect(isRetryable(-1, 'java.net.SocketTimeoutException: timeout')).toBe(true);
  });
  it('refus, introuvable, disque plein : non', () => {
    expect(isRetryable(401)).toBe(false);
    expect(isRetryable(404)).toBe(false);
    expect(isRetryable(1006)).toBe(false);
    expect(isRetryable(-1, 'ENOSPC: No space left on device')).toBe(false);
  });
});

describe('isStaleActive', () => {
  it('marqué sans tâche, file ni pause : périmé', () => {
    expect(isStaleActive({ marked: true, hasTask: false, inQueue: false, isPaused: false })).toBe(true);
  });
  it('vraiment en cours, en attente ou en pause : non', () => {
    expect(isStaleActive({ marked: true, hasTask: true })).toBe(false);
    expect(isStaleActive({ marked: true, inQueue: true })).toBe(false);
    expect(isStaleActive({ marked: true, isPaused: true })).toBe(false);
    expect(isStaleActive({ marked: false })).toBe(false);
  });
});

describe('rebase et clampParallel', () => {
  it('remplace l’adresse du serveur au démarrage', () => {
    expect(rebase('http://192.168.1.120:8096/Videos/x/stream.ts?a=1', 'http://192.168.1.120:8096', 'https://j.fr')).toBe(
      'https://j.fr/Videos/x/stream.ts?a=1'
    );
    expect(rebase('https://j.fr/v', 'https://j.fr', 'https://j.fr')).toBe('https://j.fr/v');
  });
  it('borne le nombre de téléchargements simultanés entre 1 et 4', () => {
    expect(clampParallel(0)).toBe(1);
    expect(clampParallel(9)).toBe(4);
    expect(clampParallel(undefined)).toBe(2);
  });
});
