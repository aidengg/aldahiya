#!/usr/bin/env bash
# Run on the VPS as root from inside the copied project folder:
#   bash deploy/install.sh ravenspup.aidengg.com
# arg 1 = domain (must already point at this server)
set -euo pipefail
DOMAIN="${1:?usage: install.sh <domain>}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"

apt-get update
apt-get install -y nginx certbot python3-certbot-nginx curl
if ! command -v node >/dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

id puppy >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin puppy
mkdir -p /opt/puppy-points/data
cp -r "$SRC/server.js" "$SRC/public" /opt/puppy-points/
chown -R puppy:puppy /opt/puppy-points/data

echo 'PORT=3101' > /etc/puppy-points.env
chmod 600 /etc/puppy-points.env

cp "$SRC/deploy/puppy-points.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now puppy-points
systemctl restart puppy-points

cat > /etc/nginx/sites-available/puppy-points <<NGINX
server {
    listen 80;
    server_name $DOMAIN;
    client_max_body_size 16k;
    location / {
        proxy_pass http://127.0.0.1:3101;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
NGINX
ln -sf /etc/nginx/sites-available/puppy-points /etc/nginx/sites-enabled/puppy-points
nginx -t && systemctl reload nginx

if command -v ufw >/dev/null && ufw status | grep -q active; then ufw allow 80/tcp; ufw allow 443/tcp; fi

certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect || echo "certbot failed (is the DNS A record for $DOMAIN live?). Re-run: certbot --nginx -d $DOMAIN --redirect"
echo "Done! Open https://$DOMAIN"
