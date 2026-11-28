import { pickDownloadAudio, downloadUrl } from '../src/api/jellyfin';

const streams = [
  { Type: 'Video', Index: 0 },
  { Type: 'Audio', Index: 1, Language: 'eng', IsDefault: true },
  { Type: 'Audio', Index: 2, Language: 'fre' },
  { Type: 'Audio', Index: 3, Language: 'fre', DisplayTitle: 'Français - Audiodescription' },
];

describe('pickDownloadAudio', () => {
  it('langue préférée du compte', () => {
    expect(pickDownloadAudio(streams, { AudioLanguagePreference: 'eng' })).toBe(1);
  });
  it('audiodescription si le réglage est actif', () => {
    expect(pickDownloadAudio(streams, { AudioLanguagePreference: 'eng' }, { preferAudioDescription: true })).toBe(3);
  });
  it('sans préférence (ou serveur muet) : piste française', () => {
    expect(pickDownloadAudio(streams, {})).toBe(2);
    expect(pickDownloadAudio(streams, null)).toBe(2);
  });
  it('ni préférence ni français : piste par défaut du serveur', () => {
    expect(pickDownloadAudio(streams.slice(0, 2), null)).toBeNull();
  });
});

describe('downloadUrl', () => {
  it('conversion : la piste choisie est demandée au serveur', () => {
    const url = downloadUrl('http://srv:8096', 'abc', 'mkv', { audioStreamIndex: 2 });
    expect(url).toMatch(/\/Videos\/abc\/stream\.ts\?/);
    expect(url).toContain('AudioStreamIndex=2');
  });
  it('fichier d’origine : aucune piste imposée', () => {
    expect(downloadUrl('http://srv:8096', 'abc', 'mkv', { keepOriginal: true, audioStreamIndex: 2 })).toBe(
      'http://srv:8096/Videos/abc/stream?static=true'
    );
  });
});
