import { buildOfflineSections } from '../src/utils/offlineHome';

const T = 10000000;
const ep = (id, s, e, ud = {}) => ({
  status: 'done',
  item: { Id: id, Type: 'Episode', SeriesId: 'S', SeriesName: 'Série', ParentIndexNumber: s, IndexNumber: e, RunTimeTicks: 100 * T, UserData: ud },
});

describe('buildOfflineSections', () => {
  it('null sans téléchargement terminé', () => {
    expect(buildOfflineSections({})).toBeNull();
    expect(buildOfflineSections({ a: { status: 'downloading', item: { Id: 'a' } } })).toBeNull();
  });

  it('reprendre : les éléments commencés', () => {
    const secs = buildOfflineSections({
      m: { status: 'done', item: { Id: 'm', Type: 'Movie', RunTimeTicks: 100 * T, UserData: { PlaybackPositionTicks: 10 * T, LastPlayedDate: new Date().toISOString() } } },
    });
    expect(secs.map((s) => s.key)).toEqual(['offline-resume']);
    expect(secs[0].data[0].Id).toBe('m');
  });

  it('à suivre : le prochain épisode téléchargé non vu', () => {
    const secs = buildOfflineSections({
      e1: ep('e1', 1, 1, { Played: true }),
      e2: ep('e2', 1, 2, { Played: true }),
      e3: ep('e3', 1, 3),
      e4: ep('e4', 1, 4),
    });
    const next = secs.find((s) => s.key === 'offline-next');
    expect(next.data.map((i) => i.Id)).toEqual(['e3']);
  });

  it('rien à suivre si aucun épisode de la série n’est vu', () => {
    expect(buildOfflineSections({ e1: ep('e1', 1, 1), e2: ep('e2', 1, 2) })).toEqual([]);
  });
});
