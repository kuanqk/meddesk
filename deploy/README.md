# deploy/ – production without Docker

Since 2026-11-18 meddesk runs on the hoster.kz box (`ssh hoster`, Ubuntu 22.04,
1 vCPU / 1 GB) as plain systemd services. The files here are copies of the live
config – they are **not** read from the repo, so keep them in sync by hand when
you change the server.

## What runs where

| Piece | How | Live path |
|---|---|---|
| Postgres 16 (PGDG) | `postgresql@16-main`, localhost only, db `clinic_db`, role `clinic_user` | tuning: `/etc/postgresql/16/main/conf.d/meddesk.conf` ← `deploy/postgres/meddesk.conf` |
| Django (gunicorn, 2 workers) | `meddesk-web.service`, user `meddesk`, socket `/run/meddesk/gunicorn.sock` | `/etc/systemd/system/` ← `deploy/systemd/` |
| MacDent sync (was celery beat + worker + Redis) | `meddesk-sync.timer` → `meddesk-sync.service` hourly, runs `manage.py sync_macdent --days 7` (rolling 7-day window, self-heals missed hours and late edits) with `TZ=Asia/Almaty`. After changing a unit in `deploy/systemd/`: `cp deploy/systemd/meddesk-sync.* /etc/systemd/system/ && systemctl daemon-reload` – `update.sh` does not copy units | same |
| Frontend | built `dist/`, served by system nginx | `/var/www/meddesk/dist` |
| Static (admin) | `collectstatic` | `/opt/meddesk/backend/staticfiles` |
| nginx | `desk.danadent.kz` (HTTPS, app + `/api/`), `myapp` (bare IP, same app), `meddesk-admin` (127.0.0.1:8001 only) | `/etc/nginx/sites-available/` ← `deploy/nginx/` |
| Secrets | the old `.env`, DB host switched to `127.0.0.1` | `/etc/meddesk/meddesk.env` (600, root) |
| Python | uv-managed 3.12, venv pinned by `backend/requirements.lock.txt` | `/opt/meddesk/backend/.venv` |

`docker-compose.yml` is kept for local development only.

## Everyday commands (on the server)

```bash
/opt/meddesk/update.sh                      # deploy: pull, deps, migrate, static, frontend, restart
meddesk-manage <command> [args]             # manage.py with the service env and user
meddesk-manage sync_macdent --from 2026-10-15 --to 2026-10-20   # re-sync a period
systemctl status meddesk-web                # web status
journalctl -u meddesk-web -f                # web logs
journalctl -u meddesk-sync -n 50            # last sync runs
systemctl list-timers meddesk-sync.timer    # next sync
```

## Django admin

Not reachable from outside (`/admin/` returns 404 on the public hosts).
From the Mac:

```bash
ssh -N -L 8000:127.0.0.1:8001 hoster
# then open http://localhost:8000/admin/
```

## Backups and restore

Docker was removed from the server on 2026-11-18 – there is no container
rollback any more. Restore means: a database dump plus the code from git.

```bash
# take a dump (do this before risky changes)
sudo -u postgres pg_dump -Fc clinic_db > /root/clinic_db_$(date +%F).dump

# restore into a fresh database
systemctl stop meddesk-web meddesk-sync.timer
sudo -u postgres dropdb clinic_db && sudo -u postgres createdb -O clinic_user clinic_db
sudo -u postgres pg_restore --no-owner --role=clinic_user -d clinic_db < /root/<dump>
systemctl start meddesk-web meddesk-sync.timer
```

Pre-cutover dump (Postgres 15, 2026-11-18): `/root/meddesk-cutover-2026-11-18.dump`.
