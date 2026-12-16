import AsyncStorage from '@react-native-async-storage/async-storage';
import * as api from '../src/api/jellyfin';
import {
  toMs,
  episodesSince,
  newestDate,
  mergeUnseen,
  summarize,
  foregroundCheckDue,
  runNewEpisodesCheck,
  getPendingDownloads,
  getUnseenEpisodes,
  clearUnseen,
} from '../src/utils/newEpisodes';

jest.mock('../src/api/jellyfin', () => ({
  getRecentEpisodes: jest.fn(),
  getFavoriteSeriesIds: jest.fn(),
}));

const ep = (id, date, extra = {}) => ({
  Id: id,
  Name: `Épisode ${id}`,
  SeriesId: 'tbbt',
  SeriesName: 'The Big Bang Theory',
  ParentIndexNumber: 7,
  IndexNumber: Number(id.replace(/\D/g, '')) || 1,
  DateCreated: date,
  ...extra,
});

describe('dates du serveur', () => {
  test('7 décimales acceptées', () => {
    expect(toMs('2026-12-15T18:03:11.1234567Z')).toBe(Date.parse('2026-12-15T18:03:11.123Z'));
    expect(Number.isNaN(toMs(undefined))).toBe(true);
  });

  test('ajoutés strictement après la date de référence', () => {
    const items = [ep('e3', '2026-12-15T10:00:00.0000000Z'), ep('e2', '2026-12-14T10:00:00Z'), ep('e1', '2026-12-13T10:00:00Z')];
    expect(episodesSince(items, '2026-12-14T10:00:00Z').map((e) => e.Id)).toEqual(['e3']);
    expect(newestDate(items)).toBe('2026-12-15T10:00:00.0000000Z');
    expect(episodesSince(items, null)).toEqual([]);
  });
});

describe('résumé annoncé', () => {
  test('un épisode', () => {
    expect(summarize([ep('e5', 'x', { SeriesName: 'Friends', ParentIndexNumber: 2, IndexNumber: 5 })])).toBe(
      'Nouvel épisode : Friends saison 2, épisode 5'
    );
  });

  test('regroupé par série et saison', () => {
    const list = [
      ep('a1', 'x'),
      ep('a2', 'x'),
      ep('b1', 'x', { SeriesId: 'friends', SeriesName: 'Friends', ParentIndexNumber: 2 }),
    ];
    expect(summarize(list)).toBe('3 nouveaux épisodes : The Big Bang Theory saison 7, Friends saison 2');
  });

  test('beaucoup de séries : compte seulement', () => {
    const list = ['s1', 's2', 's3', 's4', 's5'].map((s, i) => ep(`x${i}`, 'x', { SeriesId: s, SeriesName: s }));
    expect(summarize(list)).toBe('5 nouveaux épisodes dans 5 séries');
  });

  test('liste vide', () => {
    expect(summarize([])).toBe('');
  });
});

test('fusion : nouveaux en tête, sans doublon, bornée', () => {
  const merged = mergeUnseen([{ Id: 'a' }, { Id: 'b' }], [{ Id: 'c' }, { Id: 'a' }], 3);
  expect(merged.map((e) => e.Id)).toEqual(['c', 'a', 'b']);
});

test('fréquence au premier plan', () => {
  expect(foregroundCheckDue(0, 1000)).toBe(true);
  expect(foregroundCheckDue(1000, 1000 + 60000)).toBe(false);
  expect(foregroundCheckDue(1000, 1000 + 31 * 60000)).toBe(true);
});

describe('vérification', () => {
  const account = { server: 'http://srv', token: 't', userId: 'u' };

  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
  });

  test('première fois : rien annoncé, date notée ; ensuite seuls les ajouts comptent', async () => {
    api.getRecentEpisodes.mockResolvedValueOnce([ep('e1', '2026-12-13T10:00:00Z')]);
    const first = await runNewEpisodesCheck({ account, settings: {} });
    expect(first).toEqual({ first: true, fresh: [] });

    api.getRecentEpisodes.mockResolvedValueOnce([
      ep('e3', '2026-12-15T10:00:00Z'),
      ep('e2', '2026-12-14T10:00:00Z'),
      ep('e1', '2026-12-13T10:00:00Z'),
    ]);
    const second = await runNewEpisodesCheck({ account, settings: {} });
    expect(second.fresh.map((e) => e.Id)).toEqual(['e3', 'e2']);
    expect(getUnseenEpisodes(account).map((e) => e.Id)).toEqual(['e3', 'e2']);

    // Rien de neuf : rien à annoncer, la liste de l'accueil reste.
    api.getRecentEpisodes.mockResolvedValueOnce([ep('e3', '2026-12-15T10:00:00Z')]);
    const third = await runNewEpisodesCheck({ account, settings: {} });
    expect(third.fresh).toEqual([]);
    await clearUnseen(account);
    expect(getUnseenEpisodes(account)).toEqual([]);
  });

  test('favoris seulement, et téléchargement auto limité aux favoris', async () => {
    api.getRecentEpisodes.mockResolvedValueOnce([]);
    await runNewEpisodesCheck({ account, settings: {} });
    api.getRecentEpisodes.mockResolvedValueOnce([
      ep('f1', '2099-01-02T00:00:00Z', { SeriesId: 'fav' }),
      ep('n1', '2099-01-01T00:00:00Z', { SeriesId: 'other' }),
    ]);
    api.getFavoriteSeriesIds.mockResolvedValueOnce(['fav']);
    const r = await runNewEpisodesCheck({
      account,
      settings: { newEpisodesScope: 'favorites', autoDownloadNewEpisodes: true },
    });
    expect(r.fresh.map((e) => e.Id)).toEqual(['f1']);
    expect(await getPendingDownloads(account)).toEqual(['f1']);
  });
});
