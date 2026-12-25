# Bessel on a computer at home

The same images as on a server, on a computer that stays on. Nothing at home is opened to the internet: the computer
connects out to Cloudflare, and asks the image registry for new versions itself.

    phone, desktop app, Claude -> Cloudflare -> tunnel -> edge (Caddy) -> api, web
                                                          postgres, redis, worker

| File | What it does |
|---|---|
| `compose.yml`, `Caddyfile` | The containers, and which paths can be reached |
| `start.sh` | Starts Bessel when the computer starts |
| `update.sh` | Every other minute: fetches the latest published version, migrates and restarts; goes back if it doesn't start |
| `backup.sh` | Every night: database, uploaded files and settings, encrypted, to a bucket |
| `check-restore.sh` | Every month: restores the latest backup into a throwaway database |
| `install.sh` | Copies the files to `~/.local/share/bessel/home` and turns on the above |

## Settings

In `~/.config/bessel/home`, readable by you only:

- `home.env`: the `BESSEL_*` settings the API needs in production, including `BESSEL_POSTGRES_USER`, `_PASSWORD` and `_DB`.
  `BESSEL_CREDENTIALS_ENCRYPTION_KEY` has to be the one the database was written with.
- `backup.env`: `RESTIC_REPOSITORY`, `RESTIC_PASSWORD` and the bucket's `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`.
  **Keep the password somewhere else too**: without it the backups can't be opened.
- `tunnel/config.yml`: the tunnel's id, `credentials-file: /etc/cloudflared/credentials.json`, and one ingress rule,
  `service: http://edge:80`; beside it `credentials.json`.
- `live`: an empty file. Without it only the API and web app run, for trying things out: no worker, no tunnel, no updates and
  no nightly backup. Create it when Bessel moves here, after the old worker has stopped, and run `install.sh` again.

Docker has to be usable without sudo, and `loginctl enable-linger` lets Bessel start before anyone logs in. If the disk is
encrypted, someone has to type its password after a power cut.

## Restoring

`restic restore latest`, put `home.env` and `tunnel/` back, start `postgres`, `pg_restore` the dump into it, then `install.sh`
and `start.sh`. The uploaded files are in the bucket the app uses; `files.tar` is for when that is lost.
