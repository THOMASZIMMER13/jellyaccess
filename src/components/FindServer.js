import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text } from 'react-native';
import { tapFeedback } from '../utils/haptics';
import { canSearchServers, searchServers } from '../utils/serverSearch';
import { colors, spacing, ui } from '../theme';

// « http://192.168.1.120:8096 » → « 192.168.1.120:8096 », plus court à écouter.
const short = (address) => address.replace(/^https?:\/\//, '');

/**
 * « Chercher mon serveur » : trouve les serveurs Jellyfin du réseau local.
 * Un seul : son adresse est remplie. Plusieurs : l'utilisateur choisit.
 * @param onPick (address)
 */
export default function FindServer({ onPick, disabled }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [servers, setServers] = useState([]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function say(text) {
    setMessage(text);
    AccessibilityInfo.announceForAccessibility(text);
  }

  function pick(server) {
    setServers([]);
    onPick(server.address);
    say(`Adresse remplie : ${server.name}, ${short(server.address)}`);
  }

  async function search() {
    tapFeedback();
    if (busy) return;
    setBusy(true);
    setServers([]);
    say('Recherche sur ton réseau, quelques secondes…');
    let result = null;
    try {
      result = await searchServers();
    } catch {
      // dit plus bas
    }
    if (!mounted.current) return;
    setBusy(false);
    if (!result) say('La recherche a échoué. Tape l’adresse du serveur.');
    else if (!result.connected) say('Connecte d’abord ton téléphone au Wi-Fi de ton serveur.');
    else if (!result.servers.length) {
      say('Aucun serveur Jellyfin trouvé sur ce réseau. Tape son adresse.');
    } else if (result.servers.length === 1) pick(result.servers[0]);
    else {
      setServers(result.servers);
      say(`${result.servers.length} serveurs trouvés. Choisis le tien.`);
    }
  }

  if (!canSearchServers()) return null;
  const off = disabled || busy;
  return (
    <>
      <Pressable
        style={({ pressed }) => [styles.button, off && styles.off, pressed && ui.pressed]}
        onPress={search}
        disabled={off}
        android_ripple={ui.ripple}
        hitSlop={ui.hitSlop}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel="Chercher mon serveur sur le réseau local"
        accessibilityState={{ disabled: off, busy }}
      >
        <Text style={styles.text} accessible={false}>
          {busy ? 'Recherche…' : 'Chercher mon serveur'}
        </Text>
      </Pressable>
      {/* Déjà annoncé : pas de liveRegion, pour ne pas le lire deux fois. */}
      {message ? <Text style={styles.message}>{message}</Text> : null}
      {servers.map((s) => (
        <Pressable
          key={s.id}
          style={({ pressed }) => [styles.button, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            pick(s);
          }}
          android_ripple={ui.ripple}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Utiliser ${s.name}, ${short(s.address)}`}
        >
          <Text style={styles.text} accessible={false}>
            {s.name} · {short(s.address)}
          </Text>
        </Pressable>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.md,
    marginBottom: spacing.sm,
    minHeight: 52,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  off: { opacity: 0.6 },
  text: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  message: { color: colors.text, fontSize: 15, lineHeight: 22, marginBottom: spacing.sm },
});
