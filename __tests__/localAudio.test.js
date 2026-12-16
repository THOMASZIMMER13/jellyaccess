import { canKeepOriginalForDownload } from '../src/api/jellyfin';

// Fichier MKV HEVC avec une piste audio du codec donné.
const mkv = (audio) => ({
  MediaSources: [
    {
      Container: 'mkv',
      MediaStreams: [
        { Type: 'Video', Codec: 'hevc' },
        { Type: 'Audio', Codec: audio },
      ],
    },
  ],
});

describe('téléchargement gardé tel quel selon le décodage du son sur le téléphone', () => {
  test.each(['eac3', 'ac3', 'dts', 'truehd'])('%s : gardé si le téléphone décode, converti sinon', (codec) => {
    expect(canKeepOriginalForDownload(mkv(codec), { dolby: true })).toBe(true);
    expect(canKeepOriginalForDownload(mkv(codec), { dolby: false })).toBe(false);
  });

  test('AAC : toujours gardé', () => {
    expect(canKeepOriginalForDownload(mkv('aac'))).toBe(true);
  });
});
