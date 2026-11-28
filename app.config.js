/**
 * Configuration Expo dynamique : reprend app.json tel quel (`config`) et n'y
 * ajoute qu'une chose — le numéro de build Android.
 *
 * `android.versionCode` = numéro d'exécution du workflow GitHub Actions
 * (`GITHUB_RUN_NUMBER`, fourni automatiquement par Actions) : chaque APK de la
 * CI a un numéro plus grand que le précédent, donc s'installe par-dessus et
 * indique quel build est sur le téléphone. En local (pas de variable), on
 * garde la valeur d'app.json.
 *
 * Et, pour la mise à jour depuis l'app (src/utils/updater.js) : le commit et la
 * date du build (`extra.buildCommit`, `extra.buildDate` ; GITHUB_SHA fourni par
 * Actions), et la permission d'ouvrir l'installateur d'Android.
 *
 * La VERSION affichée (« 1.0.0 ») reste celle d'app.json (`expo.version`),
 * lue aussi par src/api/jellyfin.js.
 */
module.exports = ({ config }) => {
  const run = Number(process.env.GITHUB_RUN_NUMBER);
  const versionCode =
    Number.isInteger(run) && run > 0 ? run : config.android?.versionCode || 1;
  const permissions = [...(config.android?.permissions || [])];
  if (!permissions.includes('android.permission.REQUEST_INSTALL_PACKAGES')) {
    permissions.push('android.permission.REQUEST_INSTALL_PACKAGES');
  }
  return {
    ...config,
    android: { ...config.android, versionCode, permissions },
    extra: {
      ...config.extra,
      buildCommit: process.env.GITHUB_SHA || null,
      buildDate: new Date().toISOString(),
    },
  };
};
