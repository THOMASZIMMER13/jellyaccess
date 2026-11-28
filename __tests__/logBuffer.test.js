jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: null,
  writeAsStringAsync: jest.fn(() => Promise.resolve()),
  readAsStringAsync: jest.fn(() => Promise.resolve('')),
}));

// console.warn d'origine rendu muet : le test vérifie la recopie, sans bruit.
console.warn = jest.fn();

const { maskSecrets, addLine, getLogText, getLogLineCount, clearLog, MAX_LINES } = require('../src/utils/logBuffer');

describe('logBuffer', () => {
  beforeEach(() => clearLog());
  afterAll(() => clearLog()); // arrête l'écriture différée

  it('masque jetons et clés', () => {
    expect(maskSecrets('GET /Items?api_key=abc123&x=1')).toBe('GET /Items?api_key=***&x=1');
    expect(maskSecrets('MediaBrowser Client="J", Token="secret"')).toBe('MediaBrowser Client="J", Token="***"');
    expect(maskSecrets('{"AccessToken":"zzz","Name":"Tom"}')).toBe('{"AccessToken":"***","Name":"Tom"}');
    expect(maskSecrets('recorderToken: tok')).toBe('recorderToken: ***');
    expect(maskSecrets('Authorization: Bearer abc.def')).toBe('Authorization: Bearer ***');
    expect(maskSecrets('jeton github_pat_11AAbb_cc collé')).toBe('jeton *** collé');
    expect(maskSecrets('ghp_XYZ123')).toBe('***');
  });

  it('recopie console.warn dans le journal, jetons masqués', () => {
    console.warn('[test] échec', 'api_key=abc');
    expect(getLogText()).toMatch(/ W \[test\] échec api_key=\*\*\*$/);
  });

  it('ne garde que les MAX_LINES dernières lignes', () => {
    for (let i = 0; i < MAX_LINES + 20; i++) addLine('D', [`ligne ${i}`]);
    expect(getLogLineCount()).toBe(MAX_LINES);
    expect(getLogText().split('\n')[0]).toMatch(/ligne 20$/);
  });

  it('note les erreurs avec leur message', () => {
    addLine('E', [new Error('boum')]);
    expect(getLogText()).toContain('Error: boum');
  });
});
