#!/usr/bin/env bash
# Signe l'APK avec la clé privée de JellyAccess (build GitHub Actions).
#
#   signer-apk.sh verifier            la clé des secrets est-elle la bonne ?
#   signer-apk.sh signer <in> <out>   signe l'APK, puis relit sa signature
#
# Jusqu'au build 72, l'APK était signé avec la clé de debug du modèle React
# Native. Cette clé est PUBLIQUE. La signature contient donc une ROTATION
# (signature v3, Android 9 et plus) : l'ancienne clé y présente la nouvelle,
# pour que l'app installée accepte la mise à jour et garde ses données. Ensuite,
# Android n'accepte plus que la nouvelle clé.
#
# Un secret absent ou une autre clé arrêtent le build : jamais de retour à la
# clé publique.
#
# Variables : RELEASE_KEYSTORE_BASE64, RELEASE_STORE_PASSWORD, RELEASE_KEY_ALIAS,
# RELEASE_KEY_PASSWORD. Facultatif : APKSIGNER, OLD_KEYSTORE.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OLD_KEYSTORE="${OLD_KEYSTORE:-$ROOT/android/app/debug.keystore}"

fail() {
  echo "::error::$1"
  exit 1
}

for name in RELEASE_KEYSTORE_BASE64 RELEASE_STORE_PASSWORD RELEASE_KEY_ALIAS RELEASE_KEY_PASSWORD; do
  [ -n "${!name:-}" ] || fail "Secret GitHub absent : $name. L'APK n'est pas signé."
done

EXPECTED="$(tr -d '[:space:]' < "$ROOT/signing/empreinte-sha256.txt" | tr 'A-F' 'a-f')"
[[ "$EXPECTED" =~ ^[0-9a-f]{64}$ ]] || fail "signing/empreinte-sha256.txt ne contient pas une empreinte SHA-256."

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
chmod 700 "$WORK"
printf '%s' "$RELEASE_KEYSTORE_BASE64" | base64 -d > "$WORK/release.jks" || fail "RELEASE_KEYSTORE_BASE64 est illisible."

ACTUAL="$(keytool -exportcert -keystore "$WORK/release.jks" -alias "$RELEASE_KEY_ALIAS" \
  -storepass:env RELEASE_STORE_PASSWORD 2>/dev/null | sha256sum | cut -d' ' -f1)" ||
  fail "La clé des secrets ne s'ouvre pas."
[ "$ACTUAL" = "$EXPECTED" ] || fail "La clé des secrets n'est pas celle attendue ($ACTUAL)."
echo "Clé de signature : $ACTUAL"

[ "${1:-}" = "verifier" ] && exit 0
[ "${1:-}" = "signer" ] && [ $# -eq 3 ] || fail "Usage : signer-apk.sh verifier | signer <in> <out>"

if [ -z "${APKSIGNER:-}" ]; then
  APKSIGNER="$(find "$ANDROID_HOME/build-tools" -name apksigner -type f | sort -V | tail -1)"
fi
[ -n "$APKSIGNER" ] || fail "apksigner est introuvable."

# Droits laissés à l'ancienne clé : garder les données de l'app et la permission
# qu'elle déclare. Sans « permission », Android refuse la mise à jour. Pas de
# retour en arrière (rollback) : l'ancienne clé ne peut plus signer de mise à jour.
"$APKSIGNER" rotate --out "$WORK/lineage" \
  --old-signer --ks "$OLD_KEYSTORE" --ks-pass pass:android \
  --set-installed-data true --set-permission true --set-shared-uid false \
  --set-rollback false --set-auth false \
  --new-signer --ks "$WORK/release.jks" --ks-key-alias "$RELEASE_KEY_ALIAS" \
  --ks-pass env:RELEASE_STORE_PASSWORD --key-pass env:RELEASE_KEY_PASSWORD

# --rotation-min-sdk-version 28 : sans lui, seul Android 13 et plus recevrait la
# nouvelle clé.
"$APKSIGNER" sign --out "$3" --lineage "$WORK/lineage" --rotation-min-sdk-version 28 \
  --ks "$OLD_KEYSTORE" --ks-pass pass:android \
  --next-signer --ks "$WORK/release.jks" --ks-key-alias "$RELEASE_KEY_ALIAS" \
  --ks-pass env:RELEASE_STORE_PASSWORD --key-pass env:RELEASE_KEY_PASSWORD \
  "$2"

# Relecture : c'est bien la nouvelle clé qui signe, et elle seule.
SIGNERS="$("$APKSIGNER" verify --print-certs --min-sdk-version 28 "$3" |
  sed -n 's/.*certificate SHA-256 digest: *\([0-9a-f]*\).*/\1/p' | sort -u)"
[ "$SIGNERS" = "$EXPECTED" ] || fail "L'APK n'est pas signé par la seule clé attendue : $SIGNERS"
echo "APK signé : $3"
