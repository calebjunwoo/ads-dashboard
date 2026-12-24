# Run it on your own server with Docker Compose

For a company that wants the data on its own machine. `docker-compose.yml` runs four services:

- `db`: Postgres 16, data in the `pgdata` volume
- `migrate`: runs once at start-up, creates or updates the tables, then exits
- `app`: the dashboard on port 3000
- `scheduler`: calls the daily sync and the report check, because nothing else calls them outside Vercel

## Start

```bash
cp .env.example .env
# fill in .env: POSTGRES_PASSWORD, BETTER_AUTH_SECRET, BETTER_AUTH_URL, NEXT_PUBLIC_APP_URL,
# ADS_TOKEN_ENCRYPTION_KEY, CRON_SECRET, and the Google/Meta values
docker compose up -d
docker compose logs migrate     # "Applied: 0001…" on the first start
```

This downloads the images published with each release, for amd64 and arm64. Set `VERSION` in `.env` (for example `VERSION=2.1.0`) to stay on one release. To run the code in your checkout instead, use `docker compose up -d --build`.

Compose builds `DATABASE_URL` for the `app` and `migrate` services from `POSTGRES_PASSWORD`, so leave `DATABASE_URL` in `.env` as it is or remove it.

Open `http://your-server:3000`. Put a reverse proxy with HTTPS in front of it (Caddy, nginx, a load balancer) before you sign in for real, and set `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL` to the HTTPS address. Register the redirect URIs listed in [deploy-vercel.md](deploy-vercel.md#4-ad-platforms) with that address.

## Daily jobs

The scheduler runs the sync at `SYNC_AT` and the report check at `REPORT_AT`, both HH:MM in UTC (defaults 19:17 and 21:41). Each job runs once per UTC day; if the container was down at that time, the job runs once when it comes back. The report route only sends on Monday in the workspace's time zone, once per week, so a daily check is correct. Until the owner chooses a currency, the sync answers HTTP 400 and the scheduler logs that.

## Backups

The data you cannot get back from the ad platforms is your settings, members, the proposed-change history and manual exchange rates. Back up the database:

```bash
docker compose exec db pg_dump -U dashboard dashboard | gzip > dashboard-$(date +%F).sql.gz
```

Metrics can be pulled again, but only as far back as the platforms keep them.

## Upgrading

```bash
git pull
docker compose pull && docker compose up -d
```

`migrate` runs again before the new `app` starts and applies only the new migrations. See [upgrading.md](upgrading.md).
