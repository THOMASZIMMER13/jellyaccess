/**
 * Plugin Expo (prebuild) : déclare dans <queries> du manifeste Android les
 * paquets de « Mes autres applications » (Réglages, À propos). Depuis
 * Android 11, une app ne voit les autres que si elle les nomme ici : sans
 * cela, elles paraîtraient toujours absentes.
 *
 * La liste vient de src/data/otherApps.json, la même que celle de l'écran.
 */
const { withAndroidManifest } = require('expo/config-plugins');
const apps = require('../src/data/otherApps.json');

const PACKAGES = apps.map((a) => a.packageName);

function addQueries(androidManifest, packages = PACKAGES) {
  const manifest = androidManifest.manifest;
  if (!manifest.queries?.length) manifest.queries = [{}];
  const queries = manifest.queries[0];
  const known = new Set((queries.package || []).map((p) => p.$['android:name']));
  queries.package = [
    ...(queries.package || []),
    ...packages.filter((p) => !known.has(p)).map((p) => ({ $: { 'android:name': p } })),
  ];
  return androidManifest;
}

function withOtherAppsQueries(config) {
  return withAndroidManifest(config, (cfg) => {
    cfg.modResults = addQueries(cfg.modResults);
    return cfg;
  });
}

module.exports = withOtherAppsQueries;
module.exports.addQueries = addQueries;
