import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  hideSeriesFromNextUp,
  unhideSeriesFromNextUp,
  isSeriesHiddenFromNextUp,
} from '../src/utils/hiddenNextUp';

const auth = { server: 'http://srv', userId: 'u1' };
const other = { server: 'http://srv', userId: 'u2' };

describe('hiddenNextUp', () => {
  it('masque une série pour CE compte seulement, puis la remet', async () => {
    await hideSeriesFromNextUp(auth, 'S1');
    expect(isSeriesHiddenFromNextUp(auth, 'S1')).toBe(true);
    expect(isSeriesHiddenFromNextUp(other, 'S1')).toBe(false);
    await unhideSeriesFromNextUp(auth, 'S1');
    expect(isSeriesHiddenFromNextUp(auth, 'S1')).toBe(false);
  });

  it('garde le choix dans AsyncStorage', async () => {
    await hideSeriesFromNextUp(auth, 'S2');
    await new Promise((r) => setTimeout(r, 0));
    const saved = JSON.parse(await AsyncStorage.getItem('jellyaccess.hiddenNextUp'));
    expect(saved['http://srv|u1'].S2).toEqual(expect.any(Number));
  });
});
