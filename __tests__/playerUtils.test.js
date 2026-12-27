import {
  findNextDownloaded,
  findPreviousDownloaded,
  episodeContext,
  embeddedStreams,
  matchPlayerTrack,
} from '../src/components/player/playerUtils';

const ep = (id, season, index, extra = {}) => ({
  Id: id,
  Type: 'Episode',
  SeriesName: 'Série',
  SeasonName: `Saison ${season}`,
  IndexNumber: index,
  ...extra,
});
const done = (...items) =>
  Object.fromEntries(items.map((it) => [it.Id, { status: 'done', item: it }]));

describe('findNextDownloaded', () => {
  it('épisode suivant de la même saison', () => {
    const cur = ep('a', 1, 2);
    const d = done(ep('b', 1, 4), ep('c', 1, 3), ep('z', 1, 1));
    expect(findNextDownloaded(d, cur).Id).toBe('c');
  });
  it('fin de saison : premier épisode téléchargé de la saison suivante', () => {
    const cur = ep('a', 1, 10);
    const d = done(ep('b', 3, 1), ep('c', 2, 2), ep('e', 2, 1));
    expect(findNextDownloaded(d, cur).Id).toBe('e');
  });
  it('« Season 9 » du serveur et « Saison 9 » téléchargée : même saison', () => {
    const cur = ep('a', 9, 3, { SeasonName: 'Season 9', ParentIndexNumber: 9 });
    const d = done(ep('b', 9, 4), ep('z', 10, 1));
    expect(findNextDownloaded(d, cur).Id).toBe('b');
  });
  it('ne saute jamais une saison entière ni le début de la suivante', () => {
    const cur = ep('a', 1, 10);
    expect(findNextDownloaded(done(ep('b', 3, 1)), cur)).toBeNull();
    expect(findNextDownloaded(done(ep('b', 2, 5)), cur)).toBeNull();
  });
  it('ignore les téléchargements non terminés et les autres séries', () => {
    const cur = ep('a', 1, 1);
    const d = {
      b: { status: 'downloading', item: ep('b', 1, 2) },
      c: { status: 'done', item: ep('c', 1, 3, { SeriesName: 'Autre' }) },
    };
    expect(findNextDownloaded(d, cur)).toBeNull();
  });
  it('pas un épisode : rien', () => {
    expect(findNextDownloaded({}, { Id: 'f', Type: 'Movie' })).toBeNull();
  });
});

describe('findPreviousDownloaded', () => {
  it('épisode juste avant, même saison', () => {
    const d = done(ep('b', 1, 1), ep('c', 1, 3), ep('z', 1, 6));
    expect(findPreviousDownloaded(d, ep('a', 1, 5)).Id).toBe('c');
  });
  it('premier épisode : dernier de la saison d’avant', () => {
    const d = done(ep('b', 1, 9), ep('c', 1, 10), ep('z', 2, 2));
    expect(findPreviousDownloaded(d, ep('a', 2, 1)).Id).toBe('c');
  });
  it('milieu de saison : ne remonte pas à la saison d’avant', () => {
    expect(findPreviousDownloaded(done(ep('b', 1, 9)), ep('a', 2, 4))).toBeNull();
  });
});

describe('episodeContext', () => {
  it('série, saison et épisode', () => {
    expect(episodeContext(ep('a', 10, 23))).toBe('Série, saison 10, épisode 23');
    expect(episodeContext({ Type: 'Movie', Name: 'Film' })).toBe('');
  });
});

describe('pistes intégrées', () => {
  const item = {
    MediaStreams: [
      { Type: 'Video', Index: 0 },
      { Type: 'Audio', Index: 1, Language: 'eng' },
      { Type: 'Audio', Index: 2, Language: 'fre' },
      { Type: 'Audio', Index: 3, Language: 'fre', IsExternal: true },
    ],
  };
  it('embeddedStreams garde les flux intégrés du type demandé', () => {
    expect(embeddedStreams(item, 'Audio').map((s) => s.Index)).toEqual([1, 2]);
  });
  it('matchPlayerTrack : même rang et langue concordante', () => {
    const streams = embeddedStreams(item, 'Audio');
    const tracks = [{ id: 't1', language: 'en' }, { id: 't2', language: 'fr' }];
    expect(matchPlayerTrack(tracks, streams, 2)?.id).toBe('t2');
  });
  it('matchPlayerTrack : nombre de pistes différent, on ne devine pas', () => {
    const streams = embeddedStreams(item, 'Audio');
    expect(matchPlayerTrack([{ id: 't1' }], streams, 2)).toBeNull();
  });
});
