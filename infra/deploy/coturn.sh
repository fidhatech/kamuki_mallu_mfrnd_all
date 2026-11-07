#!/usr/bin/env bash
# coturn.sh <release dir> — (re)write the TURN config and make sure coturn runs on it.
# Runs as root on the backend instance: from bootstrap-instance.sh on a fresh box, and
# from deploy.sh on every release, so a config fix reaches a box that bootstrapped long
# ago. Needs EIP, AWS_REGION and SECRET_NAME from /etc/fidha/instance.env.
#
# Idempotent: coturn is only (re)started when the config changed or it isn't running,
# because a restart drops every call relayed through it at that moment.
#
# The file must be readable by the container's user. coturn/coturn runs turnserver as
# `nobody` (uid 65534); a root-owned 0600 file is unreadable to it, and coturn then
# starts SILENTLY on built-in defaults: no auth (an open relay), relay ports anywhere in
# 49152-65535 (the security group opens only 49160-49200) and no external-ip (it hands
# out its private 10.x address as the relay). Every call that needs TURN — most phones
# on mobile data — then connects signaling but carries no audio or video at all.
set -euo pipefail
REL="$(cd "$1" && pwd)"
CONF=/etc/fidha/turnserver.conf
IMAGE=coturn/coturn:4.6
TURN_UID=65534

imds() {
  local t
  t="$(curl -fsS -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 300')"
  curl -fsS -H "X-aws-ec2-metadata-token: $t" "http://169.254.169.254/latest/meta-data/$1"
}

PRIVATE_IP="$(imds local-ipv4)"
DOMAIN="${EIP//./-}.sslip.io"
TURN_SECRET="$(aws secretsmanager get-secret-value --region "$AWS_REGION" --secret-id "$SECRET_NAME" \
  --query SecretString --output text | jq -r .TURN_SECRET)"
[ -n "$TURN_SECRET" ] && [ "$TURN_SECRET" != "null" ] || { echo "error: no TURN_SECRET in $SECRET_NAME" >&2; exit 1; }

NEW="$(mktemp)"
trap 'rm -f "$NEW"' EXIT
sed -e "s|^static-auth-secret=.*|static-auth-secret=$TURN_SECRET|" -e "s|^realm=.*|realm=$DOMAIN|" \
  "$REL/infra/coturn/turnserver.conf" > "$NEW"
{
  echo "external-ip=$EIP/$PRIVATE_IP"
  # The config denies private peers; this box's own address stays allowed so two phones
  # both relayed through it can still reach each other however coturn routes it.
  echo "allowed-peer-ip=$PRIVATE_IP"
} >> "$NEW"

CHANGED=1
if [ -f "$CONF" ] && cmp -s "$NEW" "$CONF"; then CHANGED=0; fi
install -m 0600 -o "$TURN_UID" -g "$TURN_UID" "$NEW" "$CONF"

RUNNING="$(docker inspect -f '{{.State.Running}}' coturn 2>/dev/null || echo false)"
if [ "$CHANGED" = 0 ] && [ "$RUNNING" = true ]; then
  echo "coturn: config unchanged, left running"
  exit 0
fi

echo "coturn: (re)starting on $CONF (relay $EIP / $PRIVATE_IP)"
docker rm -f coturn >/dev/null 2>&1 || true
docker run -d --name coturn --restart unless-stopped --network host \
  -v "$CONF:/etc/coturn/turnserver.conf:ro" \
  "$IMAGE" -c /etc/coturn/turnserver.conf >/dev/null

# Fail loudly if coturn could not read its config again: it says so in its log and
# carries on with defaults, which is exactly the silent failure this script exists for.
sleep 3
if docker logs coturn 2>&1 | grep -qiE "cannot find config file|config file not found|Bad configuration"; then
  docker logs coturn 2>&1 | tail -n 20 >&2
  echo "error: coturn did not load $CONF" >&2
  exit 1
fi
