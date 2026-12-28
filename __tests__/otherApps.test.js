const mockNative = {
  installed: new Set(),
  apk: null,
  isInstalled: jest.fn((p) => mockNative.installed.has(p)),
  openApp: jest.fn((p) => mockNative.installed.has(p)),
  supportedAbis: jest.fn(() => ['arm64-v8a', 'armeabi-v7a']),
  readApk: jest.fn(async () => mockNative.apk),
};
const mockFile = { size: 0, free: 1e12, download: null };
const mockTask = { cancelAsync: jest.fn(async () => {}) };
const mockLaunch = jest.fn();
const mockAnnounce = jest.fn();

jest.mock('react-native', () => ({
  Platform: { OS: 'android', Version: 36 },
  AppState: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
}));
jest.mock('expo', () => ({ requireOptionalNativeModule: () => mockNative }));
jest.mock('expo-constants', () => ({ expoConfig: {} }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(async () => null) }));
jest.mock('expo-intent-launcher', () => ({ startActivityAsync: (...a) => mockLaunch(...a) }));
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  deleteAsync: jest.fn(async () => {}),
  getInfoAsync: jest.fn(async () => ({ exists: true, size: mockFile.size })),
  getFreeDiskStorageAsync: jest.fn(async () => mockFile.free),
  getContentUriAsync: jest.fn(async (u) => u.replace('file', 'content')),
  createDownloadResumable: jest.fn((url, path, options, onProgress) => ({
    ...mockTask,
    downloadAsync: () => mockFile.download({ url, path, onProgress }),
  })),
}));
jest.mock('../src/utils/announce', () => ({ announce: (m) => mockAnnounce(m) }));

const { Platform } = require('react-native');
const { apkRefusal } = require('../src/utils/apkCheck');
const { addQueries } = require('../plugins/withOtherAppsQueries');
const other = require('../src/utils/otherApps');

const [indexNotes, xfiles, lisio] = other.OTHER_APPS;
const goodApk = (app) => ({ packageName: app.packageName, versionCode: 3, minSdk: app.minSdk, signers: [app.signer] });
const response = (url, size, status = 200) => ({
  ok: status === 200,
  status,
  url,
  headers: { get: (h) => (h === 'content-length' ? String(size) : null) },
});
const status = (app) => other.getOtherAppsState()[app.id];

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockAnnounce.mockClear();
  mockLaunch.mockReset();
  mockTask.cancelAsync.mockClear();
  mockNative.installed.clear();
  mockFile.size = 1000;
  mockFile.free = 1e12;
  mockFile.download = async ({ path, onProgress }) => {
    for (const w of [100, 250, 500, 760, 1000]) {
      onProgress({ totalBytesWritten: w, totalBytesExpectedToWrite: 1000 });
    }
    return { status: 200, uri: path };
  };
  global.fetch = jest.fn(async (url) => response(url, 1000));
});

afterEach(() => {
  jest.restoreAllMocks();
  delete global.fetch;
});

describe('liste', () => {
  it('trois apps, avec paquet, empreinte et page', () => {
    expect(other.OTHER_APPS.map((a) => a.name)).toEqual(['IndexNotes', 'XFiles', 'Lisio']);
    for (const a of other.OTHER_APPS) {
      expect(a.signer).toMatch(/^[0-9a-f]{64}$/);
      expect(a.page).toMatch(/^https:\/\/github\.com\/THOMASZIMMER13\//);
      expect(a.minSdk).toBeGreaterThanOrEqual(28);
    }
  });

  it('les trois paquets sont déclarés dans <queries>, une seule fois', () => {
    const m = { manifest: { queries: [{ intent: [{}] }] } };
    addQueries(m);
    addQueries(m);
    expect(m.manifest.queries[0].package.map((p) => p.$['android:name'])).toEqual(
      other.OTHER_APPS.map((a) => a.packageName)
    );
    expect(m.manifest.queries[0].intent).toHaveLength(1);
    expect(addQueries({ manifest: {} }).manifest.queries[0].package).toHaveLength(3);
  });
});

describe('adresse des APK', () => {
  it("lit la version dans l'adresse de la release", () => {
    expect(other.versionInTag(xfiles.page, `${xfiles.page}/releases/tag/v1.1.0`)).toBe('1.1.0');
    expect(other.versionInTag(xfiles.page, `${xfiles.page}/releases`)).toBeNull();
    expect(other.versionInTag(xfiles.page, `${xfiles.page}/releases/tag/v1.1.0/../../x`)).toBeNull();
    expect(other.versionInTag(xfiles.page, 'https://exemple.fr/releases/tag/v1.1.0')).toBeNull();
    expect(other.versionInTag(xfiles.page, undefined)).toBeNull();
  });

  it("choisit l'APK d'XFiles selon le processeur", () => {
    const url = (abis) => other.xfilesApk(xfiles.page, '1.1.0', abis);
    expect(url(['arm64-v8a', 'armeabi-v7a'])).toBe(`${xfiles.page}/releases/download/v1.1.0/xfiles-1.1.0-arm64.apk`);
    expect(url(['armeabi-v7a'])).toMatch(/-armv7\.apk$/);
    expect(url(['x86_64', 'arm64-v8a'])).toMatch(/-x86_64\.apk$/);
    expect(url(['x86'])).toBeNull();
  });
});

describe("contrôle de l'APK", () => {
  const expected = { packageName: lisio.packageName, signer: lisio.signer };
  it('accepte le bon fichier, empreinte en majuscules ou non', () => {
    expect(apkRefusal(goodApk(lisio), expected, 36)).toBeNull();
    expect(apkRefusal({ ...goodApk(lisio), signers: [lisio.signer.toUpperCase()] }, expected, 36)).toBeNull();
  });
  it.each([
    ['fichier illisible', null, /application valide/],
    ['autre paquet', { packageName: 'com.pirate' }, /autre application/],
    ['autre signature', { signers: ['0'.repeat(64)] }, /signé/],
    ['aucune signature', { signers: [] }, /signé/],
    ['deux signataires', { signers: [lisio.signer, '0'.repeat(64)] }, /signé/],
    ['Android trop ancien', { minSdk: 99 }, /Android plus récent/],
  ])('refuse : %s', (_, change, message) => {
    expect(apkRefusal(change && { ...goodApk(lisio), ...change }, expected, 36)).toMatch(message);
  });
  it('refuse une empreinte attendue absente, et une version plus ancienne', () => {
    expect(apkRefusal({ ...goodApk(lisio), signers: [undefined] }, { packageName: lisio.packageName }, 36)).toMatch(/signé/);
    expect(apkRefusal(goodApk(lisio), { ...expected, minVersionCode: 4 }, 36)).toMatch(/plus ancien/);
  });
});

describe('installation', () => {
  it("n'utilise pas le réseau pour afficher la liste", () => {
    other.refreshOtherApps();
    expect(status(lisio).status).toBe('absent');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('du choix à « installée », avec une annonce tous les 25 %', async () => {
    mockNative.apk = goodApk(lisio);
    mockLaunch.mockImplementation(async () => {
      mockNative.installed.add(lisio.packageName);
      return { resultCode: -1 };
    });
    expect(await other.lookForApp(lisio)).toEqual({ url: lisio.apk, size: 1000 });
    expect(status(lisio)).toMatchObject({ status: 'found', size: 1000 });
    await other.installApp(lisio);
    expect(mockLaunch.mock.calls[0][0]).toBe('android.intent.action.INSTALL_PACKAGE');
    expect(status(lisio).status).toBe('installed');
    expect(mockAnnounce.mock.calls.map((c) => c[0])).toEqual([
      'Téléchargement de Lisio',
      'Lisio : 25 %',
      'Lisio : 50 %',
      'Lisio : 75 %',
      "Lisio : 100 %. À confirmer dans la fenêtre d'Android",
      'Lisio est installée',
    ]);
    expect(global.fetch.mock.calls.some((c) => c[0].includes('api.github.com'))).toBe(false);
    // Désinstallée ensuite : elle redevient proposée.
    mockNative.installed.clear();
    other.refreshOtherApps();
    expect(status(lisio).status).toBe('absent');
  });

  it('XFiles : version lue dans la redirection, puis APK du processeur', async () => {
    global.fetch = jest.fn(async (url) =>
      url.endsWith('/latest') ? response(`${xfiles.page}/releases/tag/v1.1.0`, 0) : response(url, 1000)
    );
    const found = await other.lookForApp(xfiles);
    expect(found.url).toBe(`${xfiles.page}/releases/download/v1.1.0/xfiles-1.1.0-arm64.apk`);
    other.giveUpApp(xfiles);
    expect(status(xfiles).status).toBe('absent');
  });

  it("mauvaise signature : refusée AVANT d'ouvrir l'installateur", async () => {
    mockNative.apk = { ...goodApk(indexNotes), signers: ['0'.repeat(64)] };
    await other.lookForApp(indexNotes);
    await other.installApp(indexNotes);
    expect(mockLaunch).not.toHaveBeenCalled();
    expect(status(indexNotes)).toMatchObject({ status: 'failed', problem: expect.stringMatching(/signé/) });
  });

  it('fichier incomplet : refusé', async () => {
    mockNative.apk = goodApk(indexNotes);
    mockFile.size = 999;
    await other.lookForApp(indexNotes);
    await other.installApp(indexNotes);
    expect(mockLaunch).not.toHaveBeenCalled();
    expect(status(indexNotes).problem).toMatch(/incomplet/);
  });

  it('pas assez de place, réseau coupé : la raison est dite', async () => {
    mockFile.free = 1500;
    await other.lookForApp(indexNotes);
    await other.installApp(indexNotes);
    expect(status(indexNotes).problem).toMatch(/place/);
    global.fetch = jest.fn(async () => {
      throw new Error('Network request failed');
    });
    expect(await other.lookForApp(indexNotes)).toBeNull();
    expect(status(indexNotes).problem).toMatch(/injoignable/);
  });

  it('refus dans la fenêtre d’Android : app encore proposée, sans échec', async () => {
    mockNative.apk = goodApk(indexNotes);
    mockLaunch.mockResolvedValue({ resultCode: 0 });
    await other.lookForApp(indexNotes);
    await other.installApp(indexNotes);
    expect(status(indexNotes).status).toBe('absent');
    expect(mockAnnounce).toHaveBeenLastCalledWith('Installation annulée');
  });

  it('annulation pendant le téléchargement : rien ne s’installe', async () => {
    mockNative.apk = goodApk(indexNotes);
    let end;
    mockFile.download = () => new Promise((r) => (end = r));
    await other.lookForApp(indexNotes);
    const running = other.installApp(indexNotes);
    await new Promise((r) => setImmediate(r));
    expect(status(indexNotes).status).toBe('downloading');
    // Une seule installation à la fois.
    expect(await other.lookForApp(lisio)).toBeNull();
    other.cancelApp();
    expect(mockTask.cancelAsync).toHaveBeenCalled();
    end(undefined);
    await running;
    expect(status(indexNotes).status).toBe('absent');
    expect(mockLaunch).not.toHaveBeenCalled();
  });

  it('Android trop ancien : le dit', () => {
    Platform.Version = 29;
    other.refreshOtherApps();
    expect(status(xfiles).status).toBe('unsupported');
    expect(other.statusText(xfiles, status(xfiles))).toMatch(/Demande Android 11/);
    Platform.Version = 36;
    other.refreshOtherApps();
    expect(status(xfiles).status).toBe('absent');
  });
});
