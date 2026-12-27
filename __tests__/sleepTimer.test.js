import { sleepLabel, sleepMinutesLeft } from '../src/hooks/useSleepTimer';

describe('minuteur de sommeil', () => {
  const now = 1000000;
  it('annonce le temps restant', () => {
    const s = { mode: 'time', minutes: 30, deadline: now + 11.2 * 60000 };
    expect(sleepMinutesLeft(s, now)).toBe(12);
    expect(sleepLabel(s, now)).toBe('Minuteur de sommeil, encore 12 minutes');
    expect(sleepLabel({ ...s, deadline: now + 20000 }, now)).toMatch('moins d’une minute');
  });
  it('fin de l’épisode et désactivé', () => {
    expect(sleepLabel({ mode: 'end' }, now)).toMatch("fin de l'épisode");
    expect(sleepLabel({ mode: 'off' }, now)).toMatch('désactivé');
  });
});
