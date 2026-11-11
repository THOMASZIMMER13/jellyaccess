import { AccessibilityInfo } from 'react-native';
import { announce } from '../src/utils/announce';

describe('announce', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('lit les annonces l’une après l’autre, sans doublon en attente', () => {
    announce('Premier');
    announce('Deuxième');
    announce('Deuxième');
    announce('   ');
    const spy = AccessibilityInfo.announceForAccessibility;
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenLastCalledWith('Premier');
    jest.advanceTimersByTime(6000);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenLastCalledWith('Deuxième');
  });
});
