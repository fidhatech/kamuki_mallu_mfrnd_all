#!/usr/bin/env bash
# One-time setup of a fresh backend instance. Runs as root, from the first build
# fidha-release fetches (see the launch template in infra/aws/stack.yml), so an ASG
# replacement rebuilds itself with no human involved. Never run by hand.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
set -a; . /etc/fidha/instance.env; set +a
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REL="$(cd "$HERE/../.." && pwd)"

imds() {
  local t
  t="$(curl -fsS -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 300')"
  curl -fsS -H "X-aws-ec2-metadata-token: $t" "http://169.254.169.254/latest/meta-data/$1"
}

echo "==> taking over the Elastic IP"
INSTANCE_ID="$(imds instance-id)"
aws ec2 associate-address --region "$AWS_REGION" --allocation-id "$EIP_ALLOCATION_ID" \
  --instance-id "$INSTANCE_ID" --allow-reassociation
until [ "$(imds public-ipv4 || true)" = "$EIP" ]; do sleep 2; done
PRIVATE_IP="$(imds local-ipv4)"
# Let's Encrypt refuses *.compute.amazonaws.com names by policy; sslip.io resolves
# <ip-dashed>.sslip.io to that IP. Swap for a real domain when there is one.
DOMAIN="${EIP//./-}.sslip.io"

echo "==> packages"
apt-get update
apt-get install -y curl jq nginx certbot python3-certbot-nginx docker.io
curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt-get install -y nodejs

echo "==> app service"
id fidha >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin fidha
cat > /etc/fidha/backend.env <<ENV
NODE_ENV=production
SECRET_NAME=$SECRET_NAME
AWS_REGION=$AWS_REGION
PORT=3000
ENV
cat > /etc/systemd/system/fidha-backend.service <<'UNIT'
[Unit]
Description=Fidha backend
After=network-online.target
Wants=network-online.target

[Service]
User=fidha
WorkingDirectory=/opt/fidha/current/backend
EnvironmentFile=/etc/fidha/backend.env
ExecStart=/usr/bin/node src/index.js
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable fidha-backend

echo "==> nginx + TLS for $DOMAIN"
sed -e "s/EC2_PUBLIC_DNS_NAME/$DOMAIN/g" -e "s/BACKEND_PORT/3000/g" \
  "$HERE/nginx-fidha-backend.conf" > /etc/nginx/sites-available/fidha-backend
ln -sf /etc/nginx/sites-available/fidha-backend /etc/nginx/sites-enabled/fidha-backend
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
# A replaced instance re-issues; Let's Encrypt allows 5 duplicate certs a week.
# Non-fatal: without a cert the app still serves on :80, and nothing else here depends on TLS.
certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos \
  --register-unsafely-without-email --redirect || echo "warning: TLS certificate not issued" >&2

echo "==> coturn"
TURN_SECRET="$(aws secretsmanager get-secret-value --region "$AWS_REGION" --secret-id "$SECRET_NAME" \
  --query SecretString --output text | jq -r .TURN_SECRET)"
sed -e "s|^static-auth-secret=.*|static-auth-secret=$TURN_SECRET|" -e "s|^realm=.*|realm=$DOMAIN|" \
  "$REL/infra/coturn/turnserver.conf" > /etc/fidha/turnserver.conf
echo "external-ip=$EIP/$PRIVATE_IP" >> /etc/fidha/turnserver.conf
chmod 600 /etc/fidha/turnserver.conf
docker rm -f coturn 2>/dev/null || true
docker run -d --name coturn --restart unless-stopped --network host \
  -v /etc/fidha/turnserver.conf:/etc/coturn/turnserver.conf:ro \
  coturn/coturn:4.6 -c /etc/coturn/turnserver.conf

touch /etc/fidha/.bootstrapped
echo "==> bootstrap done: https://$DOMAIN"
