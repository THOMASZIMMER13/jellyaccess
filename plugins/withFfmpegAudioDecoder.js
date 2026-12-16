/**
 * Plugin Expo (prebuild) : ajoute au projet Android le décodeur audio FFmpeg
 * de Jellyfin pour le lecteur (media3 / ExoPlayer).
 *
 * Il décode en logiciel l'AC3, l'E-AC3 (Dolby), le DTS et le TrueHD quand le
 * téléphone n'a pas de décodeur matériel : le serveur n'a plus à convertir le
 * son. expo-video l'active via patches/expo-video+3.0.16.patch (mode
 * « extension ON » : le décodeur du téléphone reste prioritaire).
 *
 * La version DOIT suivre celle de media3 utilisée par expo-video (1.8.0 pour
 * expo-video 3.0.x). Bibliothèque sous licence GPL-3.0 :
 * https://github.com/jellyfin/jellyfin-androidx-media
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const DEPENDENCY = 'implementation "org.jellyfin.media3:media3-ffmpeg-decoder:1.8.0+1"';

function addDependency(gradle) {
  if (gradle.includes('media3-ffmpeg-decoder')) return gradle;
  return gradle.replace(
    /dependencies\s*\{/,
    (m) => `${m}\n    // Décodeur audio FFmpeg (Dolby, DTS, TrueHD) : plugins/withFfmpegAudioDecoder.js\n    ${DEPENDENCY}\n`
  );
}

function withFfmpegAudioDecoder(config) {
  return withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = addDependency(cfg.modResults.contents);
    return cfg;
  });
}

module.exports = withFfmpegAudioDecoder;
module.exports.addDependency = addDependency;
