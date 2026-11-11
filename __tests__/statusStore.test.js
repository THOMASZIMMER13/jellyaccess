import {
  setStatusOverride,
  clearStatusOverride,
  reconcileFromServer,
  statusOf,
  subscribeStatus,
  getStatusVersion,
} from '../src/utils/statusStore';

const item = (id, ud) => ({ Id: id, RunTimeTicks: 1000, UserData: ud });

describe('statusStore', () => {
  it('un changement fait à la main prime sur le serveur', () => {
    const it = item('x1', { IsFavorite: false, Played: false, PlayedPercentage: 30 });
    setStatusOverride('x1', { IsFavorite: true });
    expect(statusOf(it, null)).toEqual({ favorite: true, played: false, percent: 30 });
    setStatusOverride('x1', { Played: true });
    expect(statusOf(it, null)).toEqual({ favorite: true, played: true, percent: 0 });
  });

  it('prévient les abonnés et change de version', () => {
    const fn = jest.fn();
    const unsub = subscribeStatus(fn);
    const v = getStatusVersion();
    setStatusOverride('x2', { Played: true });
    expect(fn).toHaveBeenCalled();
    expect(getStatusVersion()).toBe(v + 1);
    unsub();
  });

  it('disparaît quand le serveur montre le même état', () => {
    setStatusOverride('x3', { IsFavorite: true });
    reconcileFromServer([item('x3', { IsFavorite: true })]);
    expect(statusOf(item('x3', { IsFavorite: false }), null).favorite).toBe(false);
  });

  it('reste tant que le serveur montre encore l’ancien état', () => {
    setStatusOverride('x4', { IsFavorite: true });
    reconcileFromServer([item('x4', { IsFavorite: false })]);
    expect(statusOf(item('x4', { IsFavorite: false }), null).favorite).toBe(true);
  });

  it('clearStatusOverride annule un seul champ', () => {
    setStatusOverride('x5', { IsFavorite: true, Played: true });
    clearStatusOverride('x5', 'Played');
    const s = statusOf(item('x5', { IsFavorite: false, Played: false }), null);
    expect(s).toMatchObject({ favorite: true, played: false });
  });

  it('expire au bout de 10 minutes', () => {
    const now = Date.now();
    const spy = jest.spyOn(Date, 'now').mockReturnValue(now);
    setStatusOverride('x6', { IsFavorite: true });
    spy.mockReturnValue(now + 10 * 60 * 1000 + 1);
    expect(statusOf(item('x6', { IsFavorite: false }), null).favorite).toBe(false);
    spy.mockRestore();
  });
});
