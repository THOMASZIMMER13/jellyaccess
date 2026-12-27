import { rotorActions, runRotorAction, MAX_ROTOR_ACTIONS } from '../src/utils/rotorActions';
import { slimEpisode } from '../src/utils/newEpisodes';

const ev = (actionName) => ({ nativeEvent: { actionName } });

describe('actions du rotor', () => {
  it('noms techniques fixes, libellés lus', () => {
    const list = [{ name: "Télécharger l'épisode" }, { name: 'Ajouter aux favoris' }];
    expect(rotorActions(list)).toEqual([
      { name: 'ja_0', label: "Télécharger l'épisode" },
      { name: 'ja_1', label: 'Ajouter aux favoris' },
    ]);
    expect(rotorActions([])).toBeUndefined();
    expect(rotorActions(Array(50).fill({ name: 'x' }))).toHaveLength(MAX_ROTOR_ACTIONS);
  });

  it('exécute la bonne action, ignore les autres', () => {
    const a = jest.fn();
    const b = jest.fn();
    const list = [{ name: 'a', onPress: a }, { name: 'b', onPress: b }];
    expect(runRotorAction(ev('ja_1'), list)).toBe(true);
    expect(b).toHaveBeenCalledTimes(1);
    expect(a).not.toHaveBeenCalled();
    expect(runRotorAction(ev('ja_7'), list)).toBe(false);
    expect(runRotorAction(ev('increment'), list)).toBe(false);
  });
});

describe('nouveaux épisodes', () => {
  it('garde le nom de la saison (rangement des téléchargements)', () => {
    expect(slimEpisode({ Id: 'a', SeasonName: 'Season 2' }).SeasonName).toBe('Season 2');
  });
});
