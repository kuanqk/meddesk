#!/bin/bash
# Deploy meddesk on the production box (no Docker): pull, deps, migrate,
# static, frontend build, restart. Run as root on the server:
#   /opt/meddesk/update.sh
# Layout and services: deploy/README.md.
set -euo pipefail

APP=/opt/meddesk
export UV_CACHE_DIR=/var/cache/uv
cd "$APP"

git pull --ff-only

# Backend: exact versions from the lock file (same as the old container).
uv pip sync --python backend/.venv/bin/python backend/requirements.lock.txt
chmod -R o+rX backend/.venv
meddesk-manage migrate --noinput
meddesk-manage collectstatic --noinput

# Frontend: build, then swap the served copy in one rsync.
# 1 GB RAM box: cap Node's heap so the build does not push everything to swap.
(cd frontend && npm ci --no-audit --no-fund && NODE_OPTIONS=--max-old-space-size=512 npm run build)
rsync -a --delete frontend/dist/ /var/www/meddesk/dist/
chown -R root:www-data /var/www/meddesk && chmod -R o+rX /var/www/meddesk

systemctl restart meddesk-web
systemctl is-active meddesk-web
curl -s -o /dev/null -w "desk.danadent.kz: %{http_code}\n" https://desk.danadent.kz/
