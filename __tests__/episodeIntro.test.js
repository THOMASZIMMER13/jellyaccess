import { spokenPosition, spokenTitle, describeStart } from '../src/utils/episodeIntro';

const ep = {
  Type: 'Episode',
  SeriesName: 'The Big Bang Theory',
  ParentIndexNumber: 5,
  IndexNumber: 15,
  Name: "La Contrat de l'amitié",
  Overview: 'Sheldon révise le contrat de colocation.',
};

test('positions parlées', () => {
  expect(spokenPosition(277)).toBe('4 min 37');
  expect(spokenPosition(240)).toBe('4 min');
  expect(spokenPosition(3720)).toBe('1 h 02 min');
  expect(spokenPosition(1)).toBe('1 seconde');
  expect(spokenPosition(45)).toBe('45 secondes');
});

test('titre d’un épisode et d’un film', () => {
  expect(spokenTitle(ep)).toBe("The Big Bang Theory, saison 5, épisode 15, La Contrat de l'amitié");
  expect(spokenTitle({ Type: 'Movie', Name: 'Amélie' })).toBe('Amélie');
});

test('phrase de démarrage', () => {
  expect(describeStart(ep, 277)).toBe(
    "The Big Bang Theory, saison 5, épisode 15, La Contrat de l'amitié. Reprise à 4 min 37"
  );
  expect(describeStart(ep, 0)).toMatch(/Lecture depuis le début$/);
  expect(describeStart(ep, 0, 'full')).toMatch(/Sheldon révise le contrat de colocation\.$/);
  expect(describeStart(null, 0)).toBe('');
});
