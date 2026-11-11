import { FRESHNESS_MS, shouldRefresh } from '../src/utils/freshness';

describe('shouldRefresh', () => {
  it('recharge sans chargement réussi ou après un échec', () => {
    expect(shouldRefresh(0, false, 1000)).toBe(true);
    expect(shouldRefresh(500, true, 1000)).toBe(true);
  });
  it('ne recharge pas dans la fenêtre de fraîcheur', () => {
    expect(shouldRefresh(1000, false, 1000 + FRESHNESS_MS - 1)).toBe(false);
  });
  it('recharge une fois la fenêtre passée', () => {
    expect(shouldRefresh(1000, false, 1000 + FRESHNESS_MS)).toBe(true);
  });
});
