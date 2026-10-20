/**
 * Adresses réseau : distinguer le réseau local d'Internet, pour avertir quand
 * un mot de passe ou un jeton circulerait EN CLAIR (http://) sur Internet.
 */

// Nom d'hôte d'une adresse (« http://nas.local:8096/jf » → « nas.local »),
// en minuscules ; crochets IPv6 retirés. Chaîne vide si illisible.
export function hostOf(url) {
  const m = String(url || '')
    .trim()
    .match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?(\[[^\]]+\]|[^:/?#]+)/i);
  if (!m) return '';
  return m[1].replace(/^\[|\]$/g, '').toLowerCase();
}

// Adresse en http:// (non chiffrée).
export function isPlainHttp(url) {
  return /^http:\/\//i.test(String(url || '').trim());
}

// Hôte du réseau local : localhost, plages IPv4 privées (10/8, 172.16/12,
// 192.168/16), lien local (169.254/16), noms .local / .lan / .home.arpa,
// nom sans point (« nas »), IPv6 de bouclage, locales (fc00::/7) et de lien
// (fe80::/10).
export function isPrivateHost(host) {
  const h = String(host || '').toLowerCase();
  if (!h) return false;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (/\.(local|lan|home\.arpa)$/.test(h)) return true;

  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }

  if (h.includes(':')) {
    // IPv6
    return h === '::1' || /^f[cd][0-9a-f]{0,2}:/.test(h) || /^fe[89ab][0-9a-f]?:/.test(h);
  }

  // Nom court sans point : résolu sur le réseau local (« nas », « jellyfin »).
  return !h.includes('.');
}

// Vrai si l'adresse est en http:// ET pointe hors du réseau local : les
// identifiants y passeraient en clair sur Internet.
export function isInsecureRemote(url) {
  return isPlainHttp(url) && !isPrivateHost(hostOf(url));
}
