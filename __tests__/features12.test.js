import AsyncStorage from '@react-native-async-storage/async-storage';
import * as api from '../src/api/jellyfin';
import { createStillWatching } from '../src/hooks/useStillWatching';
import { spokenCode } from '../src/hooks/useQuickConnect';
import { initDeviceId } from '../src/utils/deviceId';
import { createEta, etaText, secondsLeft } from '../src/utils/downloadEta';
import { applyRemembered, rememberTrack, rememberedTracks } from '../src/utils/seriesTracks';
import { airDay, dayTitle, episodeLine, groupByDay } from '../src/utils/upcoming';

const SERVER = 'https://jelly.exemple.fr';
const AUTH = { server: SERVER, userId: 'u1' };

// Faux serveur : [méthode chemin] → { status, json }.
function fakeServer(routes) {
  global.fetch = jest.fn(async (url, { method }) => {
    const path = url.slice(SERVER.length).split('?')[0];
    const r = routes[`${method} ${path}`] || { status: 404 };
    return {
      ok: !r.status || r.status === 200,
      status: r.status || 200,
      text: async () => JSON.stringify(r.json),
    };
  });
}
afterEach(() => {
  delete global.fetch;
});

describe('Jellyfin 12', () => {
  it("les images d'aperçu utilisent « ApiKey », seul nom encore accepté", () => {
    const t = api.makeTrickplay(SERVER, 'jeton', {
      Id: 'i1',
      Trickplay: { s: { 320: { Interval: 10000, TileWidth: 10, TileHeight: 10, Width: 320, Height: 180 } } },
    });
    expect(t.tileFor(25).uri).toBe(`${SERVER}/Videos/i1/Trickplay/320/0.jpg?ApiKey=jeton`);
  });

  it('un épisode annoncé, sans fichier, ne passe jamais pour un épisode à lire', async () => {
    const Items = [{ Id: 'a', LocationType: 'FileSystem' }, { Id: 'b', LocationType: 'Virtual' }];
    fakeServer({ 'GET /Shows/s1/Episodes': { json: { Items } } });
    expect((await api.getEpisodes(SERVER, 't', 'u1', 's1', 'x')).map((e) => e.Id)).toEqual(['a']);
    expect((await api.getSeriesEpisodes(SERVER, 't', 'u1', 's1')).map((e) => e.Id)).toEqual(['a']);
  });
});

describe('identifiant du téléphone', () => {
  const sent = async () => {
    fakeServer({ 'GET /QuickConnect/Connect': { json: { Authenticated: false } } });
    await api.quickConnectAuthorized(SERVER, 's');
    return global.fetch.mock.calls[0][1].headers.Authorization.match(/DeviceId="([^"]+)"/)[1];
  };
  beforeEach(() => AsyncStorage.clear());

  it("une installation connectée garde l'ancien : sa session y est liée", async () => {
    await initDeviceId([{ token: 't' }]);
    expect(await sent()).toBe('jellyaccess-android');
  });

  it('une nouvelle installation a le sien, gardé ensuite', async () => {
    const id = await initDeviceId([]);
    expect(id).toMatch(/^jellyaccess-android-\w{8,}$/);
    expect(await initDeviceId([{ token: 't' }])).toBe(id);
    expect(await sent()).toBe(id);
  });

  it("l'ancien est remplacé dès qu'aucun compte n'a plus de session", async () => {
    await initDeviceId([{ token: 't' }]);
    expect(await initDeviceId([{ token: null, expired: true }])).not.toBe('jellyaccess-android');
  });
});

describe('piste gardée pour la série', () => {
  const audio = (Index, Language, DisplayTitle) => ({ Type: 'Audio', Index, Language, DisplayTitle });
  const sub = (Index, Language, DisplayTitle, extra) => ({ Type: 'Subtitle', Index, Language, DisplayTitle, ...extra });
  const auto = { audio: 1, subtitle: null };

  it('même langue et même nom, quel que soit le rang', () => {
    const streams = [audio(1, 'eng', 'Anglais'), audio(2, 'fre', 'Français AD'), audio(3, 'fre', 'Français 5.1')];
    const wanted = { audio: { language: 'fr', title: 'Français 5.1' } };
    expect(applyRemembered(streams, auto, wanted).audio).toBe(3);
  });

  it("autre nom : même langue, sans confondre l'audiodescription", () => {
    const streams = [audio(1, 'fre', 'Français Audiodescription'), audio(2, 'fre', 'Français Stéréo')];
    expect(applyRemembered(streams, auto, { audio: { language: 'fre', title: 'VF 5.1' } }).audio).toBe(2);
    expect(
      applyRemembered(streams, { audio: 2 }, { audio: { language: 'fre', title: 'VF audiodescription' } }).audio
    ).toBe(1);
  });

  it("langue absente de l'épisode : choix habituel de l'app", () => {
    const streams = [audio(1, 'eng', 'Anglais')];
    expect(applyRemembered(streams, auto, { audio: { language: 'jpn', title: 'Japonais' } })).toEqual(auto);
    expect(applyRemembered(streams, auto, null)).toBe(auto);
  });

  it('sous-titres : désactivés, forcés ou complets, jamais en image', () => {
    const streams = [
      sub(4, 'fre', 'Français PGS', { IsTextSubtitleStream: false }),
      sub(5, 'fre', 'Français forcés', { IsForced: true }),
      sub(6, 'fre', 'Français'),
    ];
    expect(applyRemembered(streams, auto, { subtitle: { off: true } }).subtitle).toBe(-1);
    expect(applyRemembered(streams, auto, { subtitle: { language: 'fr', title: 'VF' } }).subtitle).toBe(6);
    expect(applyRemembered(streams, auto, { subtitle: { language: 'fr', title: 'VF forcés' } }).subtitle).toBe(5);
  });

  it('retenue par série et par compte, audio et sous-titres séparément', async () => {
    await rememberTrack(AUTH, 's1', 'audio', { Language: 'eng', DisplayTitle: 'Anglais' });
    await rememberTrack(AUTH, 's1', 'subtitle', null);
    expect(await rememberedTracks(AUTH, 's1')).toEqual({
      audio: { language: 'eng', title: 'Anglais' },
      subtitle: { off: true },
    });
    expect(await rememberedTracks(AUTH, 's2')).toBeNull();
    expect(await rememberedTracks({ ...AUTH, userId: 'u2' }, 's1')).toBeNull();
    expect(await rememberedTracks(AUTH, undefined)).toBeNull(); // un film
  });
});

describe('« Tu regardes toujours ? »', () => {
  it('jamais, si le réglage est à zéro ou absent', () => {
    const s = createStillWatching();
    for (let i = 0; i < 20; i++) expect(s.episodeEnded(i % 2 ? 0 : undefined)).toBe(false);
  });

  it('au bout du nombre choisi, puis le compte repart', () => {
    const s = createStillWatching();
    expect([1, 2, 3, 4, 5, 6].map(() => s.episodeEnded(3))).toEqual([false, false, true, false, false, true]);
  });

  it('un geste remet le compte à zéro', () => {
    const s = createStillWatching();
    s.episodeEnded(2);
    s.touch();
    expect(s.episodeEnded(2)).toBe(false);
  });

  it('un saut depuis la notification est un geste, pas la lecture normale', () => {
    const s = createStillWatching();
    s.episodeEnded(2);
    s.tick('e1', 10, 1, 0);
    s.tick('e1', 11, 1, 1000);
    s.tick('e1', 71, 1, 61000); // écran verrouillé : une mesure par minute
    s.tick('e1', 72, 1, 100000); // coupure du réseau
    s.tick('e2', 0, 1, 101000); // épisode suivant
    expect(s.episodeEnded(2)).toBe(true);
    s.episodeEnded(2);
    s.tick('e2', 11, 1, 102000); // +10 s d'un coup
    expect(s.episodeEnded(2)).toBe(false);
  });

  it('en vitesse 2, la position avance deux fois plus vite sans être un saut', () => {
    const s = createStillWatching();
    s.episodeEnded(2);
    s.tick('e1', 0, 2, 0);
    s.tick('e1', 60, 2, 30000);
    expect(s.episodeEnded(2)).toBe(true);
  });
});

describe('prochains épisodes', () => {
  const now = new Date(2026, 11, 30, 22, 15);

  it('titres des jours', () => {
    expect(dayTitle(new Date(2026, 11, 30), now)).toBe("Aujourd'hui");
    expect(dayTitle(new Date(2026, 11, 31), now)).toBe('Demain');
    expect(dayTitle(new Date(2027, 0, 1), now)).toBe('Vendredi 1er janvier 2027');
    expect(dayTitle(new Date(2027, 2, 28), new Date(2027, 2, 20))).toBe('Dimanche 28 mars');
  });

  it('une date à minuit UTC reste le même jour, quel que soit le fuseau', () => {
    expect(airDay('2027-01-02T00:00:00.0000000Z')).toEqual(new Date(2027, 0, 2));
    expect(airDay('')).toBeNull();
    expect(airDay('bientôt')).toBeNull();
  });

  it('groupés par jour, dans l’ordre, sans les épisodes passés ni sans date', () => {
    const ep = (Id, PremiereDate) => ({ Id, PremiereDate });
    const groups = groupByDay(
      [
        ep('c', '2027-01-02T00:00:00Z'),
        ep('a', '2026-12-31T00:00:00Z'),
        ep('vieux', '2026-12-29T00:00:00Z'),
        ep('b', '2026-12-31T00:00:00Z'),
        ep('sans', null),
      ],
      now
    );
    expect(groups.map((g) => [g.title, g.data.map((e) => e.Id)])).toEqual([
      ['Demain', ['a', 'b']],
      ['Samedi 2 janvier 2027', ['c']],
    ]);
  });

  it('ligne lue', () => {
    expect(episodeLine({ ParentIndexNumber: 2, IndexNumber: 5, Name: 'Le Retour' })).toBe(
      'saison 2, épisode 5, Le Retour'
    );
  });
});

describe('connexion par code', () => {
  it('code lu chiffre par chiffre', () => {
    expect(spokenCode('123456')).toBe('1 2 3 4 5 6');
  });

  it('demande, attente, puis ouverture de session', async () => {
    fakeServer({
      'POST /QuickConnect/Initiate': { json: { Code: '123456', Secret: 'abc' } },
      'GET /QuickConnect/Connect': { json: { Authenticated: true } },
      'POST /Users/AuthenticateWithQuickConnect': {
        json: { AccessToken: 'jeton', User: { Id: 'u1', Name: 'thomas' } },
      },
    });
    expect(await api.startQuickConnect(`${SERVER}/`)).toEqual({ code: '123456', secret: 'abc' });
    expect(await api.quickConnectAuthorized(SERVER, 'abc')).toBe(true);
    expect(await api.authenticateWithCode(SERVER, 'abc')).toEqual({
      token: 'jeton',
      userId: 'u1',
      userName: 'thomas',
    });
  });

  it('désactivée sur le serveur : dit clairement, sans fermer la session', async () => {
    const unauthorized = jest.fn();
    api.setUnauthorizedHandler(unauthorized);
    fakeServer({
      'POST /QuickConnect/Initiate': { status: 401 },
      'GET /QuickConnect/Enabled': { json: false },
      'POST /QuickConnect/Authorize': { status: 401 },
    });
    await expect(api.startQuickConnect(SERVER)).rejects.toThrow(/n'accepte pas/);
    await expect(api.authorizeQuickConnect(SERVER, 't', '123456')).rejects.toThrow(/n'accepte pas/);
    expect(unauthorized).not.toHaveBeenCalled();
    api.setUnauthorizedHandler(null);
  });

  it('code inconnu', async () => {
    fakeServer({ 'GET /QuickConnect/Enabled': { json: true }, 'POST /QuickConnect/Authorize': { status: 404 } });
    await expect(api.authorizeQuickConnect(SERVER, 't', '000000')).rejects.toThrow(/inconnu ou expiré/);
  });
});

describe('temps restant', () => {
  it('vitesse mesurée, rien avant 8 secondes, et baisse si tout se fige', () => {
    const e = createEta();
    e.update('a', 0, 0);
    e.update('a', 0.05, 5000);
    expect(e.rate('a', 5000)).toBe(0);
    e.update('a', 0.1, 10000);
    expect(e.rate('a', 10000)).toBeCloseTo(0.01);
    expect(e.rate('a', 20000)).toBeCloseTo(0.005);
    expect(e.rate('inconnu')).toBe(0);
    e.update('a', -1, 21000);
    expect(e.rate('a', 21000)).toBe(0);
  });

  it('suit les 45 dernières secondes, et repart après un nouvel essai', () => {
    const e = createEta();
    for (let s = 0; s <= 100; s += 5) e.update('a', s < 50 ? 0 : (s - 50) / 100, s * 1000);
    expect(e.rate('a', 100000)).toBeCloseTo(0.01, 2);
    e.update('a', 0.01, 101000);
    expect(e.rate('a', 101000)).toBe(0);
  });

  it('groupe : les épisodes en attente comptent pour un fichier entier', () => {
    expect(secondsLeft([0.5], [0.01])).toBeCloseTo(50);
    expect(secondsLeft([0.5, -2, -2], [0.01, 0, 0])).toBeCloseTo(250);
    expect(secondsLeft([-1], [0])).toBe(0);
  });

  it('texte', () => {
    expect([0, 30, 61, 240, 700, 3600, 4700, 7200].map(etaText)).toEqual([
      '',
      'encore moins d’une minute',
      'encore 2 minutes',
      'encore 4 minutes',
      'encore 15 minutes',
      'encore 1 heure',
      'encore 1 heure 20',
      'encore 2 heures',
    ]);
  });
});
