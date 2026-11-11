import { searchDownloads } from '../src/utils/localSearch';

const d = (id, Name, extra = {}) => ({ status: 'done', item: { Id: id, Name, ...extra } });
const downloads = {
  a: d('a', 'Épisode pilote', { SeriesName: 'Les Héros', ParentIndexNumber: 1, IndexNumber: 2 }),
  b: d('b', 'La suite', { SeriesName: 'Les Héros', ParentIndexNumber: 1, IndexNumber: 1 }),
  c: d('c', 'Amélie'),
  e: { status: 'downloading', item: { Id: 'e', Name: 'Amélie 2' } },
};

describe('searchDownloads', () => {
  it('sans accents ni majuscules', () => {
    expect(searchDownloads(downloads, 'AMELIE').map((i) => i.Id)).toEqual(['c']);
    expect(searchDownloads(downloads, 'episode').map((i) => i.Id)).toEqual(['a']);
  });
  it('cherche aussi dans le nom de la série, triée par épisode', () => {
    expect(searchDownloads(downloads, 'heros').map((i) => i.Id)).toEqual(['b', 'a']);
  });
  it('terme vide : rien', () => {
    expect(searchDownloads(downloads, '  ')).toEqual([]);
  });
});
