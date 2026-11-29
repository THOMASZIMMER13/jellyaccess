import {
  setServerAddresses,
  serverAddresses,
  baseFor,
  probeServer,
  checkSameServer,
  getItem,
} from '../src/api/jellyfin';

const MAIN = 'https://jelly.example.fr';
const LOCAL = 'http://192.168.1.120:8096';

// Faux réseau : `up` = adresses joignables, `ids` = identifiant de chacune.
function fakeNetwork({ up, ids = {} }) {
  global.fetch = jest.fn(async (url) => {
    const base = Object.keys(ids).find((b) => url.startsWith(b)) || url.split('/').slice(0, 3).join('/');
    if (!up.includes(base)) throw new TypeError('Network request failed');
    if (url.endsWith('/System/Info/Public')) {
      return { ok: true, json: async () => ({ Id: ids[base] || 'srv1' }) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ Id: 'item', from: base }) };
  });
}

beforeAll(() => jest.spyOn(console, 'log').mockImplementation(() => {}));
afterAll(() => console.log.mockRestore());
afterEach(() => {
  delete global.fetch;
});

describe('adresses du serveur', () => {
  it('sans secours : une seule adresse, la principale', () => {
    setServerAddresses('https://seul.example/', null);
    expect(serverAddresses('https://seul.example')).toEqual(['https://seul.example']);
    expect(baseFor('https://seul.example/')).toBe('https://seul.example');
  });

  it('les deux répondent : la locale est choisie', async () => {
    setServerAddresses(MAIN, LOCAL, 'srv1');
    fakeNetwork({ up: [MAIN, LOCAL], ids: { [MAIN]: 'srv1', [LOCAL]: 'srv1' } });
    expect(await probeServer(MAIN)).toBe(LOCAL);
  });

  it('dehors (locale injoignable) : la principale est choisie', async () => {
    setServerAddresses(MAIN, LOCAL, 'srv1');
    fakeNetwork({ up: [MAIN], ids: { [MAIN]: 'srv1', [LOCAL]: 'srv1' } });
    expect(await probeServer(MAIN)).toBe(MAIN);
  });

  it('une adresse locale qui mène à un AUTRE serveur est ignorée', async () => {
    setServerAddresses(MAIN, LOCAL, 'srv1');
    fakeNetwork({ up: [MAIN, LOCAL], ids: { [MAIN]: 'srv1', [LOCAL]: 'autre' } });
    expect(await probeServer(MAIN)).toBe(MAIN);
  });

  it('requête en échec réseau : bascule sur l’autre adresse', async () => {
    setServerAddresses(MAIN, LOCAL, 'srv1');
    fakeNetwork({ up: [MAIN, LOCAL], ids: { [MAIN]: 'srv1', [LOCAL]: 'srv1' } });
    await probeServer(MAIN); // locale choisie
    fakeNetwork({ up: [MAIN], ids: { [MAIN]: 'srv1', [LOCAL]: 'srv1' } }); // on quitte la maison
    const item = await getItem(MAIN, 'tok', 'u1', 'item');
    expect(item.from).toBe(MAIN);
    expect(baseFor(MAIN)).toBe(MAIN);
  });

  it('checkSameServer refuse un autre serveur', async () => {
    fakeNetwork({ up: [MAIN, LOCAL], ids: { [MAIN]: 'srv1', [LOCAL]: 'autre' } });
    expect(await checkSameServer(MAIN, LOCAL)).toEqual({
      ok: false,
      reason: 'Cette adresse mène à un autre serveur Jellyfin.',
    });
    fakeNetwork({ up: [MAIN, LOCAL], ids: { [MAIN]: 'srv1', [LOCAL]: 'srv1' } });
    expect(await checkSameServer(MAIN, LOCAL)).toEqual({ ok: true, serverId: 'srv1' });
  });
});
