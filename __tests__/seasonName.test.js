import { frenchSeasonName } from '../src/utils/mediaUtils';

describe('frenchSeasonName', () => {
  it('« Season N » devient « Saison N »', () => {
    expect(frenchSeasonName('Season 5')).toBe('Saison 5');
    expect(frenchSeasonName('season 12')).toBe('Saison 12');
  });
  it('un vrai titre reste tel quel', () => {
    expect(frenchSeasonName('Saison 1')).toBe('Saison 1');
    expect(frenchSeasonName('Spéciaux')).toBe('Spéciaux');
    expect(frenchSeasonName('Season 1: Pilot')).toBe('Season 1: Pilot');
    expect(frenchSeasonName(undefined)).toBeUndefined();
  });
});
