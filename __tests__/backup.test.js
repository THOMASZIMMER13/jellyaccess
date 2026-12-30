const mockLaunch = jest.fn();
const mockNative = { writeText: jest.fn(async () => {}), readText: jest.fn(async () => 'contenu') };

jest.mock('expo-intent-launcher', () => ({ startActivityAsync: (...a) => mockLaunch(...a) }));
jest.mock('expo-secure-store', () => ({}));
jest.mock('../src/utils/apkCheck', () => ({ nativeApps: () => mockNative }));

const {
  FIELDS,
  backupFileName,
  buildBackup,
  openBackupFile,
  parseBackup,
  planImport,
  saveBackupFile,
} = require('../src/utils/backup');
const { DEFAULTS } = require('../src/context/SettingsContext');

const TV = {
  id: 'pl_1',
  name: 'Ma TV',
  channels: [{ name: 'Une', group: 'Infos', logo: '', url: 'http://tv.exemple.fr/user/motdepasse/1' }],
};
const ACCOUNT = {
  server: 'https://jelly.exemple.fr/',
  altServer: 'http://192.168.1.10:8096',
  serverId: 'srv1',
  userId: 'u1',
  userName: 'thomas',
  token: 'JETON-SECRET',
};
const settings = { ...DEFAULTS, playbackSpeed: 1.5, recorderToken: 'JETON-ENREGISTREUR', smartDownloads: true };
const file = (extra) => JSON.stringify({ app: 'JellyAccess', format: 1, settings: {}, ...extra });

describe('export', () => {
  it('chaque réglage est sauvegardé, sauf le jeton et un réglage abandonné', () => {
    // Un nouveau réglage doit être ajouté à FIELDS (ou exclu ici, exprès).
    const missing = Object.keys(DEFAULTS).filter((k) => !FIELDS[k]);
    expect(missing.sort()).toEqual(['deviceDecodesDolby', 'recorderToken']);
    for (const [k, f] of Object.entries(FIELDS)) {
      expect(f.ok(DEFAULTS[k])).toBe(true);
      expect(f.show(DEFAULTS[k])).toBeTruthy();
    }
  });

  it('aucun jeton, compte ou identifiant dans le fichier', () => {
    const text = buildBackup({
      settings: { ...settings, recorderUrl: 'http://nom:motdepasse@exemple.fr' },
      accounts: [ACCOUNT],
    });
    for (const secret of ['JETON', 'motdepasse', 'thomas', 'u1"']) expect(text).not.toContain(secret);
    expect(JSON.parse(text).playlists).toEqual([]);
  });

  it('playlists seulement si demandées', () => {
    const text = buildBackup({ settings, playlists: [TV] });
    expect(parseBackup(text).playlists[0]).toMatchObject({ name: 'Ma TV', channels: [{ name: 'Une' }] });
  });

  it('nom de fichier daté', () => {
    expect(backupFileName(new Date(2026, 0, 5))).toBe('JellyAccess-reglages-2026-01-05.json');
  });
});

describe('lecture', () => {
  it.each(['', 'bonjour', '[]', 'null', '{"app":"Autre","settings":{}}', '{"app":"JellyAccess"}'])(
    'refuse : %s',
    (text) => {
      expect(() => parseBackup(text)).toThrow(/pas une sauvegarde/);
    }
  );

  it('refuse un format plus récent ou absent', () => {
    expect(() => parseBackup(file({ format: 2 }))).toThrow(/plus récente/);
    expect(() => parseBackup(file({ format: undefined }))).toThrow(/plus récente/);
  });

  it('ignore les valeurs anormales, inconnues, et un jeton ajouté à la main', () => {
    const b = parseBackup(
      file({
        settings: {
          playbackSpeed: 99,
          autoPlayNext: 'oui',
          audioOnlyMode: 'constructor',
          maxBitrate: 4000000,
          recorderToken: 'x',
          recorderUrl: 'javascript:alert(1)',
          inconnu: 1,
        },
        servers: [{ server: 'https://a.fr', altServer: 'ftp://b' }, null, { server: 'https://a.fr', altServer: 'http://b' }],
        playlists: [{ name: 'x', channels: [{ url: 'file:///data' }, null] }, 3],
      })
    );
    expect(b).toEqual({ settings: { maxBitrate: 4000000 }, servers: [], playlists: [] });
  });
});

describe('changements proposés', () => {
  it('même téléphone : rien à changer', () => {
    const state = { settings, accounts: [ACCOUNT], playlists: [TV] };
    const plan = planImport(parseBackup(buildBackup(state)), state);
    expect(plan).toEqual({ lines: [], notes: [], patch: {}, addresses: [], playlists: [] });
  });

  it('nouveau téléphone : tout est repris et annoncé en clair', () => {
    const backup = parseBackup(buildBackup({ settings, accounts: [ACCOUNT], playlists: [TV] }));
    const fresh = { ...ACCOUNT, server: 'https://jelly.exemple.fr', altServer: undefined, serverId: undefined };
    const plan = planImport(backup, { settings: DEFAULTS, accounts: [fresh], playlists: [] });
    expect(plan.patch).toEqual({ playbackSpeed: 1.5, smartDownloads: true });
    expect(plan.addresses).toEqual([
      { userId: 'u1', altServer: 'http://192.168.1.10:8096', serverId: 'srv1' },
    ]);
    expect(plan.lines).toEqual([
      'Vitesse de lecture : 1,5 fois. Avant : 1 fois',
      'Téléchargements intelligents : activé. Avant : désactivé',
      'Adresse de secours de https://jelly.exemple.fr : http://192.168.1.10:8096. Avant : aucune',
      'Playlist TV ajoutée : Ma TV, 1 chaîne',
    ]);
  });

  it('adresse de secours : jamais pour un autre serveur, et signalée sans compte', () => {
    const backup = parseBackup(buildBackup({ settings, accounts: [ACCOUNT] }));
    const other = { ...ACCOUNT, altServer: undefined, serverId: 'autre' };
    expect(planImport(backup, { settings, accounts: [other] }).addresses).toEqual([]);
    expect(planImport(backup, { settings, accounts: [] }).notes).toHaveLength(1);
  });
});

describe('fichier', () => {
  it("écrit là où l'utilisateur le demande, ou rien s'il renonce", async () => {
    mockLaunch.mockResolvedValueOnce({ resultCode: 0 });
    expect(await saveBackupFile('x')).toBe(false);
    expect(mockNative.writeText).not.toHaveBeenCalled();
    mockLaunch.mockResolvedValueOnce({ resultCode: -1, data: 'content://drive/1' });
    expect(await saveBackupFile('x')).toBe(true);
    expect(mockNative.writeText).toHaveBeenCalledWith('content://drive/1', 'x');
  });

  it('lit le fichier choisi, ou rien', async () => {
    mockLaunch.mockResolvedValueOnce({ resultCode: 0 });
    expect(await openBackupFile()).toBeNull();
    mockLaunch.mockResolvedValueOnce({ resultCode: -1, data: 'content://drive/1' });
    expect(await openBackupFile()).toBe('contenu');
  });
});
