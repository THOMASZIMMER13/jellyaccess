import { nextEpisodesToKeep, planSmartDownloads } from '../src/utils/smartDownloads';

jest.mock('../src/api/jellyfin', () => ({}));

const ep = (id, played = false) => ({ Id: id, UserData: { Played: played } });

describe('prochains épisodes à garder', () => {
  test('après le dernier épisode vu', () => {
    const list = [ep('e1', true), ep('e2', true), ep('e3'), ep('e4'), ep('e5')];
    expect(nextEpisodesToKeep(list, 2).map((e) => e.Id)).toEqual(['e3', 'e4']);
  });

  test('un épisode non vu AVANT le dernier vu est ignoré (sauté exprès)', () => {
    const list = [ep('e1'), ep('e2', true), ep('e3')];
    expect(nextEpisodesToKeep(list, 3).map((e) => e.Id)).toEqual(['e3']);
  });

  test('série jamais commencée : le début ; série finie : rien', () => {
    expect(nextEpisodesToKeep([ep('a'), ep('b')], 1).map((e) => e.Id)).toEqual(['a']);
    expect(nextEpisodesToKeep([ep('a', true)], 2)).toEqual([]);
  });
});

describe('plan d’un passage', () => {
  const downloaded = new Set(['e3', 'old', 'manual']);
  const base = {
    count: 2,
    isDownloaded: (id) => downloaded.has(id),
    isActive: () => false,
    played: (id) => id === 'old' || id === 'manual',
  };

  test('télécharge ce qui manque, efface seulement les épisodes gérés et vus', () => {
    const plan = planSmartDownloads({
      ...base,
      seriesEpisodes: [[ep('old', true), ep('e3'), ep('e4'), ep('e5')]],
      managed: ['old', 'e3'],
    });
    expect(plan.toDownload.map((e) => e.Id)).toEqual(['e4']);
    expect(plan.toDelete).toEqual(['old']); // « manual » (téléchargé à la main) n'est jamais effacé
  });

  test('un épisode géré non vu reste, même s’il n’est plus dans les prochains', () => {
    const plan = planSmartDownloads({
      ...base,
      seriesEpisodes: [],
      managed: ['e3'],
    });
    expect(plan.toDelete).toEqual([]);
  });
});
