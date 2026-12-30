#!/bin/sh
# Lance coturn d'après le .env. L'adresse publique est relue dans le DNS à chaque
# démarrage : si votre box en change, un redémarrage suffit à la reprendre.
set -eu

[ -n "${TURN_HOST:-}" ] || { echo "TURN_HOST est vide dans le .env" >&2; exit 1; }
[ "${#TURN_SECRET}" -ge 16 ] || { echo "TURN_SECRET est vide ou trop court (openssl rand -hex 32)" >&2; exit 1; }

PUBLIC=$(getent ahostsv4 "$TURN_HOST" | awk '{ print $1; exit }')
[ -n "$PUBLIC" ] || { echo "$TURN_HOST ne se résout pas" >&2; exit 1; }

set -- -c /etc/coturn/turnserver.conf \
  --use-auth-secret --static-auth-secret="$TURN_SECRET" --realm="$TURN_HOST" \
  --listening-port="${TURN_PORT:-3478}" \
  --min-port="${TURN_MIN_PORT:-49160}" --max-port="${TURN_MAX_PORT:-49200}"

# Derrière une box, la machine a une adresse privée : il faut annoncer l'autre.
if [ -n "${TURN_LOCAL_IP:-}" ]; then
  set -- "$@" --listening-ip="$TURN_LOCAL_IP" --relay-ip="$TURN_LOCAL_IP" \
    --external-ip="$PUBLIC/$TURN_LOCAL_IP"
else
  set -- "$@" --external-ip="$PUBLIC"
fi
exec turnserver "$@"
