import { fetchPublicInfo, normalizeServer } from '../api/jellyfin';
import { nativeApps } from './apkCheck';

const PORT = 8096; // port habituel de Jellyfin

/** Recherche possible sur cet appareil ? (module natif, Android seulement) */
export const canSearchServers = () => !!nativeApps()?.searchServers;

// Adresse annoncée par un serveur : { Address, Id, Name }. Null si illisible.
function announced(text) {
  try {
    const address = normalizeServer(JSON.parse(text)?.Address);
    return /^https?:\/\/[^/]/i.test(address) ? address : null;
  } catch {
    return null;
  }
}

/** Adresses à vérifier, de la plus sûre à la moins sûre, sans doublon. */
export function candidates({ replies = [], open = [] }) {
  const list = [
    ...replies.map((r) => announced(r.text)),
    // L'adresse annoncée peut être celle d'un conteneur, injoignable d'ici.
    ...replies.map((r) => `http://${r.from}:${PORT}`),
    ...open.map((ip) => `http://${ip}:${PORT}`),
  ];
  return [...new Set(list.filter(Boolean))];
}

/**
 * Serveurs Jellyfin du réseau local. Chaque adresse est vérifiée : elle doit
 * répondre, et se présenter comme Jellyfin (Emby utilise le même port).
 * @returns {{ connected: boolean, servers: { id, name, address }[] }}
 *          connected = false : ni Wi-Fi ni câble, rien n'a été cherché
 */
export async function searchServers() {
  const found = await nativeApps().searchServers(PORT);
  const urls = candidates(found);
  const infos = await Promise.allSettled(urls.map((url) => fetchPublicInfo(url, 5000)));
  const servers = [];
  infos.forEach((r, i) => {
    const info = r.value;
    if (!/jellyfin/i.test(info?.ProductName || '')) return;
    if (servers.some((s) => s.id === info.Id)) return; // même serveur, autre adresse
    servers.push({ id: info.Id, name: info.ServerName || 'Serveur Jellyfin', address: urls[i] });
  });
  return { connected: found.connected, servers };
}
