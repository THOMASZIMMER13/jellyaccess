jest.mock('expo-intent-launcher', () => ({ startActivityAsync: jest.fn() }));
jest.mock('expo-secure-store', () => {
  const store = {};
  return {
    getItemAsync: jest.fn(async (k) => store[k] ?? null),
    setItemAsync: jest.fn(async (k, v) => {
      store[k] = v;
    }),
    deleteItemAsync: jest.fn(async (k) => {
      delete store[k];
    }),
  };
});

const AsyncStorage = require('@react-native-async-storage/async-storage');
const {
  isUpdateAvailable,
  githubErrorMessage,
  setGithubToken,
  getGithubToken,
  checkForUpdate,
  autoCheckDue,
} = require('../src/utils/updater');

describe('isUpdateAvailable', () => {
  it('même commit : pas de mise à jour', () => {
    expect(isUpdateAvailable('ABC123', 'abc123')).toBe(false);
  });
  it('autre commit : mise à jour', () => {
    expect(isUpdateAvailable('abc123', 'def456')).toBe(true);
  });
  it('build local (commit inconnu) : la release est proposée', () => {
    expect(isUpdateAvailable(null, 'def456')).toBe(true);
  });
  it('release sans commit : rien', () => {
    expect(isUpdateAvailable('abc', null)).toBe(false);
  });
});

describe('jeton et recherche', () => {
  afterEach(() => {
    delete global.fetch;
  });

  it('enregistre, relit et efface le jeton', async () => {
    await setGithubToken('  github_pat_x  ');
    expect(await getGithubToken()).toBe('github_pat_x');
    await setGithubToken('');
    expect(await getGithubToken()).toBe('');
  });

  it('sans jeton (dépôt public) : la release est lue sans en-tête Authorization', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        target_commitish: 'abc1234567',
        assets: [{ id: 7, name: 'app-release.apk', size: 10, browser_download_url: 'https://github.com/x/apk' }],
      }),
    }));
    const r = await checkForUpdate();
    expect(global.fetch.mock.calls[0][1].headers.Authorization).toBeUndefined();
    expect(r.asset).toEqual({ id: 7, size: 10, url: 'https://github.com/x/apk' });
    await AsyncStorage.clear();
  });

  it('lit la release et note la date de recherche', async () => {
    await setGithubToken('github_pat_x');
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        target_commitish: 'def4567890',
        published_at: '2026-11-28T10:00:00Z',
        assets: [{ id: 42, name: 'app-release.apk', size: 70000000 }],
      }),
    }));
    const r = await checkForUpdate();
    expect(global.fetch.mock.calls[0][0]).toBe(
      'https://api.github.com/repos/THOMASZIMMER13/jellyaccess/releases/tags/android-latest'
    );
    expect(global.fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer github_pat_x');
    expect(r).toMatchObject({ available: true, shortCommit: 'def4567', asset: { id: 42, size: 70000000 } });
    await new Promise((res) => setTimeout(res, 0));
    expect(await autoCheckDue()).toBe(false);
    expect(await autoCheckDue(Date.now() + 25 * 3600 * 1000)).toBe(true);
    await AsyncStorage.clear();
  });

  it('limite de requêtes : message en français', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 403 }));
    await expect(checkForUpdate()).rejects.toThrow(/limite les requêtes/);
  });

  it('jeton refusé : message en français', async () => {
    await setGithubToken('github_pat_x');
    global.fetch = jest.fn(async () => ({ ok: false, status: 401 }));
    await expect(checkForUpdate()).rejects.toThrow(githubErrorMessage(401));
  });
});
