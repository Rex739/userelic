#!/usr/bin/env bash
# One-off root setup for the userelic backend: database, service, nginx site, HTTPS. Safe to run again.
# Usage: sudo DOMAIN=api.example.com deploy/setup-server.sh   (see README, Deploying)
# It only adds userelic's own files; other sites and services are not changed.
set -euo pipefail
DOMAIN=${DOMAIN:?Set DOMAIN, for example DOMAIN=api.example.com}
APP=$(cd "$(dirname "$0")/.." && pwd)
SITE=/etc/nginx/sites-available/$DOMAIN
[ "$(id -u)" = 0 ] || { echo "Run with sudo"; exit 1; }
[ -f "$APP/.env" ] || { echo "Create $APP/.env first"; exit 1; }
RUN_AS=$(stat -c %U "$APP")
NODE=$APP/../bin/node # its own copy of Node 26, so updates to other tools cannot break it
[ -x "$NODE" ] || NODE=$(command -v node)
PORT=$(sed -n 's/^PORT=//p' "$APP/.env")
PORT=${PORT:-8080}

echo "== Database"
DB_PASS=$(sed -nE 's#^DATABASE_URL=postgres://userelic:([0-9a-f]+)@.*#\1#p' "$APP/.env")
[ -n "$DB_PASS" ] || { echo "No database password in $APP/.env"; exit 1; }
cd /tmp
if [ "$(sudo -u postgres psql -Atc "select 1 from pg_roles where rolname='userelic'")" != 1 ]; then
  sudo -u postgres psql -qv ON_ERROR_STOP=1 <<< "create role userelic login password '$DB_PASS'"
fi
if [ "$(sudo -u postgres psql -Atc "select 1 from pg_database where datname='userelic'")" != 1 ]; then
  sudo -u postgres createdb -O userelic userelic
fi

echo "== Service"
cat > /etc/systemd/system/userelic.service <<UNIT
[Unit]
Description=userelic backend
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
User=$RUN_AS
WorkingDirectory=$APP
ExecStart=$(realpath "$NODE") --env-file=.env src/server.ts
Restart=always
RestartSec=5
MemoryMax=700M
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable -q userelic
systemctl restart userelic
for _ in $(seq 45); do curl -sf -m 5 "http://127.0.0.1:$PORT/v1/health" >/dev/null && ok=1 && break; sleep 1; done
[ "${ok:-}" = 1 ] || { echo "The backend did not start:"; journalctl -u userelic -n 30 --no-pager; exit 1; }
echo "Backend is running on 127.0.0.1:$PORT"

echo "== nginx"
if [ ! -e "$SITE" ]; then
  cat > "$SITE" <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_set_header Host \$host;
        # Overwritten, not appended: the backend trusts this header for its rate limits.
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 120s;
    }
}
NGINX
fi
ln -sfn "$SITE" "/etc/nginx/sites-enabled/$DOMAIN"
if ! nginx -t; then rm -f "/etc/nginx/sites-enabled/$DOMAIN"; echo "nginx rejected the site; it was switched off again"; exit 1; fi
systemctl reload nginx

echo "== HTTPS"
if hostname -I | tr ' ' '\n' | grep -qxF "$(getent ahostsv4 "$DOMAIN" | awk 'NR==1 {print $1}')"; then
  certbot --nginx -d "$DOMAIN" --non-interactive --redirect --keep-until-expiring
  echo "Live: https://$DOMAIN/v1/health"
else
  echo "$DOMAIN does not point to this server yet. Add the DNS record, then run this script again."
fi
