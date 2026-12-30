# quant-os

Quantitative trading operating system — monorepo containing the API, web dashboard, quant engine, and infrastructure.

## Repository Structure

```
apps/
  api/        — Fastify + Drizzle ORM backend (TypeScript)
  web/        — Next.js dashboard (TypeScript)
  quant/      — Python quant engine (signals, strategies, market data)
packages/     — Shared packages (types, utils, UI components)
docker/       — Docker Compose, Nginx, Prometheus, Grafana, Loki configs
scripts/      — Operational scripts (backup, restore)
.github/      — CI/CD workflows
```

## Getting Started

### Prerequisites

- Node.js 20+ (see `.nvmrc`)
- pnpm 9.1.0+
- Python 3.11+
- Docker + Docker Compose

### Local Development

```bash
# Install dependencies
pnpm install

# Copy environment variables
cp .env.example .env
# Edit .env with your values

# Start infrastructure (Postgres, Redis)
docker-compose -f docker/docker-compose.yml up postgres redis -d

# Run all apps in dev mode
pnpm dev
```

### Production Deployment

Deployments are automated via GitHub Actions on push to `main`. The workflow:

1. Runs typecheck, lint, and Python static analysis
2. Creates a pre-deploy database backup
3. Builds and pushes Docker images to GHCR
4. SSHs into the VPS and runs `docker-compose pull && up`
5. Performs a health check against `/api/health`

Required GitHub secrets: `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, `TURBO_TOKEN`, `TURBO_TEAM`.

---

## Backup System

Data is the most valuable asset. The backup system protects PostgreSQL data with daily automated backups, 30-day retention, and optional cloud offload to Backblaze B2.

### How It Works

- `scripts/backup.sh` — runs `pg_dump` inside the running Postgres container, compresses with gzip, validates the file size, rotates old backups, and optionally uploads to B2.
- `scripts/restore.sh` — safely restores from any `.sql.gz` backup (drops/recreates the DB, restores, restarts services).
- The `backup` service in `docker/docker-compose.yml` keeps a container alive that can be exec'd into or run one-shot.

### Setting Up the Daily Cron (VPS)

Add this to the VPS crontab (`crontab -e` as the deploy user):

```cron
# quant-os daily backup — runs at 01:00 UTC
0 1 * * * /opt/quant-os/scripts/backup.sh >> /var/log/quant-backup.log 2>&1
```

Backups are stored in `/opt/quant-os/backups` with 30-day retention.

### Manual Backup

```bash
# On the VPS
cd /opt/quant-os
bash scripts/backup.sh

# Or via Docker Compose (one-shot)
docker-compose -f docker/docker-compose.yml run --rm backup /backup.sh
```

### Manual Restore

```bash
# On the VPS — replace the filename with your target backup
cd /opt/quant-os
bash scripts/restore.sh backups/quant_os_20250101_010000.sql.gz
```

The restore script will:
1. Prompt for confirmation (type `yes`)
2. Create a safety backup of the current database
3. Stop the `api` and `quant` services
4. Drop and recreate the database
5. Restore from the specified backup
6. Restart services

### Cloud Backup (Backblaze B2)

Set `B2_BUCKET` in your `.env` or environment to enable automatic upload after each backup:

```bash
B2_BUCKET=your-b2-bucket-name
```

Requires the [Backblaze B2 CLI](https://www.backblaze.com/b2/docs/quick_command_line.html) (`pip install b2`) to be installed on the host.

### Backup Rules

| Rule | Detail |
|------|--------|
| Pre-deploy backup | Automatically runs before every production deployment |
| Daily cron | `0 1 * * *` on the VPS |
| Retention | 30 days (configurable via `RETENTION_DAYS`) |
| Minimum size check | Backups < 1 KB are rejected as corrupt |
| Storage location | Never back up to the same disk as the data — use `/opt/quant-os/backups` (separate volume) or B2 |
| Monthly restore test | Test the restore process monthly and document the result |

### Weekly CI Smoke Test

The CI pipeline runs a weekly backup script validation every Sunday at 02:00 UTC:
- `shellcheck` lints both scripts for correctness
- Syntax check (`bash -n`) validates parsing
- Grep assertions verify all required logic is present

---

## Monitoring

Prometheus + Grafana + Loki are included in the Docker Compose stack.

- Grafana listens on the server only, at `127.0.0.1:3005`. Run `ssh -L 3005:127.0.0.1:3005 <user>@<host>`, then open `http://localhost:3005/monitoring/`
- Behind the bundled Nginx config it is also at `http://<host>/monitoring/`
- Default password: set `GRAFANA_PASSWORD` in `.env`

## Environment Variables

See `.env.example` for all required and optional variables.
