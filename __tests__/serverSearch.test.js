import { nativeApps } from '../src/utils/apkCheck';
import { candidates, searchServers } from '../src/utils/serverSearch';

jest.mock('../src/utils/apkCheck', () => ({ nativeApps: jest.fn() }));

const jellyfin = (Id, ServerName) => ({ Id, ServerName, ProductName: 'Jellyfin Server' });

// Réseau simulé : ce que voit le module natif, et ce que dit chaque adresse.
function network(found, infos) {
  nativeApps.mockReturnValue({
    searchServers: jest.fn(async () => ({ connected: true, replies: [], open: [], ...found })),
  });
  global.fetch = jest.fn(async (url) => {
    const info = infos[url.replace('/System/Info/Public', '')];
    if (!info) throw new Error('injoignable');
    return { ok: true, json: async () => info };
  });
}
afterEach(() => {
  delete global.fetch;
});

describe('recherche du serveur sur le réseau local', () => {
  it('serveur dans Docker, muet à la question de Jellyfin : trouvé par son port', async () => {
    network(
      { open: ['192.168.1.120'] },
      { 'http://192.168.1.120:8096': jellyfin('s1', 'Séries') }
    );
    expect(await searchServers()).toEqual({
      connected: true,
      servers: [{ id: 's1', name: 'Séries', address: 'http://192.168.1.120:8096' }],
    });
  });

  it('adresse annoncée injoignable : remplacée par celle qui a répondu', async () => {
    const text = JSON.stringify({ Address: 'http://172.17.0.2:8096', Id: 's1', Name: 'Séries' });
    network(
      { replies: [{ from: '192.168.1.120', text }], open: ['192.168.1.120'] },
      { 'http://192.168.1.120:8096': jellyfin('s1', 'Séries') }
    );
    expect((await searchServers()).servers.map((s) => s.address)).toEqual(['http://192.168.1.120:8096']);
  });

  it('un même serveur n’est proposé qu’une fois, à l’adresse qu’il annonce', async () => {
    const text = JSON.stringify({ Address: 'http://192.168.1.5:9000/', Id: 's1' });
    network(
      { replies: [{ from: '192.168.1.5', text }], open: ['192.168.1.5', '192.168.1.6'] },
      {
        'http://192.168.1.5:9000': jellyfin('s1', 'A'),
        'http://192.168.1.5:8096': jellyfin('s1', 'A'),
        'http://192.168.1.6:8096': jellyfin('s2', 'B'),
      }
    );
    expect((await searchServers()).servers.map((s) => s.address)).toEqual([
      'http://192.168.1.5:9000',
      'http://192.168.1.6:8096',
    ]);
  });

  it('ce qui n’est pas Jellyfin est écarté (Emby a le même port)', async () => {
    network(
      { open: ['192.168.1.7', '192.168.1.8'] },
      { 'http://192.168.1.7:8096': { Id: 'e1', ServerName: 'Emby' } }
    );
    expect((await searchServers()).servers).toEqual([]);
  });

  it('une réponse illisible ou une adresse bizarre ne casse rien', () => {
    const replies = [
      { from: '192.168.1.9', text: 'bonjour' },
      { from: '192.168.1.9', text: '{"Address":"javascript:alert(1)"}' },
      { from: '192.168.1.9', text: 'null' },
    ];
    expect(candidates({ replies })).toEqual(['http://192.168.1.9:8096']);
  });

  it('sans Wi-Fi ni câble : dit, sans rien chercher', async () => {
    network({ connected: false }, {});
    expect(await searchServers()).toEqual({ connected: false, servers: [] });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
