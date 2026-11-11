import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  effectiveStatus,
  pickResumeTicks,
  saveLocalProgress,
  getLocalProgress,
  peekLocalProgress,
  forgetLocalProgress,
} from '../src/utils/localProgress';

const T = 10000000; // ticks par seconde
const iso = (ms) => new Date(ms).toISOString();

describe('effectiveStatus', () => {
  it('sans position locale : statut du serveur', () => {
    expect(effectiveStatus({ Played: false, PlayedPercentage: 40 }, 100 * T, null)).toEqual({
      played: false,
      percent: 40,
    });
    expect(effectiveStatus({ Played: true, PlayedPercentage: 90 }, 100 * T, null)).toEqual({
      played: true,
      percent: 0,
    });
  });

  it('position en attente plus récente : le téléphone gagne', () => {
    const now = Date.now();
    const local = { ticks: 25 * T, savedAt: now, pending: true };
    const server = { Played: false, PlayedPercentage: 5, LastPlayedDate: iso(now - 3600000) };
    expect(effectiveStatus(server, 100 * T, local)).toEqual({ played: false, percent: 25 });
  });

  it('une copie déjà reçue ne contredit jamais un « vu » du serveur', () => {
    const now = Date.now();
    const local = { ticks: 25 * T, savedAt: now, pending: false };
    const server = { Played: true, LastPlayedDate: iso(now - 3600000) };
    expect(effectiveStatus(server, 100 * T, local).played).toBe(true);
  });

  it('lecture ailleurs plus récente : le serveur gagne', () => {
    const now = Date.now();
    const local = { ticks: 25 * T, savedAt: now - 3600000, pending: true };
    const server = { Played: false, PlayedPercentage: 60, LastPlayedDate: iso(now) };
    expect(effectiveStatus(server, 100 * T, local).percent).toBe(60);
  });

  it('élément terminé hors ligne : vu', () => {
    const local = { ticks: 99 * T, savedAt: Date.now(), pending: true, played: true };
    expect(effectiveStatus(undefined, 100 * T, local)).toEqual({ played: true, percent: 0 });
  });
});

describe('pickResumeTicks', () => {
  it('hors ligne (pas de données serveur) : position du téléphone', () => {
    expect(pickResumeTicks(undefined, { ticks: 42 * T, savedAt: Date.now() })).toBe(42 * T);
  });
  it('terminé : repart du début', () => {
    expect(pickResumeTicks(undefined, { ticks: 99 * T, savedAt: Date.now(), played: true })).toBe(0);
  });
  it('sans position locale : position du serveur', () => {
    expect(pickResumeTicks({ PlaybackPositionTicks: 7 * T }, null)).toBe(7 * T);
  });
});

describe('saveLocalProgress', () => {
  beforeEach(() => AsyncStorage.clear());

  it('enregistre et relit une position', async () => {
    await saveLocalProgress('a', 12.7 * T, { pending: true, auth: { server: 's', userId: 'u' } });
    const e = await getLocalProgress('a');
    expect(e).toMatchObject({ ticks: Math.floor(12.7 * T), pending: true, server: 's', userId: 'u' });
    expect(peekLocalProgress('a')).toBe(e);
    expect(JSON.parse(await AsyncStorage.getItem('jellyaccess.progress')).a.ticks).toBe(e.ticks);
  });

  it('un « vu » en attente survit à une position notée ensuite', async () => {
    await saveLocalProgress('b', 99 * T, { pending: true, played: true });
    await saveLocalProgress('b', 98 * T);
    expect(await getLocalProgress('b')).toMatchObject({ played: true, pending: true });
  });

  it('sauf « non vu » choisi à la main', async () => {
    await saveLocalProgress('c', 99 * T, { pending: true, played: true });
    await saveLocalProgress('c', 0, { pending: true, unplayed: true });
    expect(await getLocalProgress('c')).toMatchObject({ played: false, unplayed: true });
  });

  it('forgetLocalProgress efface la position', async () => {
    await saveLocalProgress('d', 5 * T);
    await forgetLocalProgress('d');
    expect(await getLocalProgress('d')).toBeNull();
  });
});
