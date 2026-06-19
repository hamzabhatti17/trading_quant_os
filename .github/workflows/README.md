# GitHub Actions — quant-os CI/CD

## Workflows

| File | Trigger | Purpose |
|------|---------|---------|
| `ci.yml` | push / PR → `main` | Typecheck, lint, build, Python static analysis |
| `deploy.yml` | push → `main` only | Build Docker images, push to GHCR, deploy to VPS |

---

## Required GitHub Secrets

Go to **Settings → Secrets and variables → Actions → New repository secret** and add each of the following.

### VPS / SSH

| Secret | Description |
|--------|-------------|
| `VPS_HOST` | Public IP or hostname of your VPS (e.g. `123.45.67.89` or `vps.example.com`) |
| `VPS_USER` | SSH username on the VPS (e.g. `ubuntu`, `deploy`) |
| `VPS_SSH_KEY` | Private SSH key whose public counterpart is in `~/.ssh/authorized_keys` on the VPS. Paste the full PEM content including `-----BEGIN ... KEY-----` headers. |

### Container Registry

| Secret | Description |
|--------|-------------|
| `GITHUB_TOKEN` | **Automatically provided** by GitHub Actions — no manual setup needed. Used to push images to `ghcr.io`. |

### Turborepo Remote Cache *(optional but recommended)*

| Secret | Description |
|--------|-------------|
| `TURBO_TOKEN` | API token from [vercel.com/account/tokens](https://vercel.com/account/tokens) or your self-hosted Turborepo cache server |
| `TURBO_TEAM` | Your Vercel team slug (e.g. `my-org`) or the team identifier for your cache server |

> If `TURBO_TOKEN` / `TURBO_TEAM` are not set the workflows still run correctly — Turborepo simply falls back to local filesystem caching.

---

## VPS Prerequisites

The deploy job SSHs into the VPS and runs `docker-compose` commands. Make sure:

1. Docker and Docker Compose are installed on the VPS.
2. The project is checked out at `/opt/quant-os` with a valid `docker-compose.yml`.
3. The VPS can pull from `ghcr.io` (either public images or `docker login ghcr.io` with a PAT that has `read:packages` scope).
4. Port `80` (or whichever port `/api/health` is served on) is open in the VPS firewall.

---

## Image Tags

All images are pushed to GitHub Container Registry under the repository owner's namespace:

```
ghcr.io/<owner>/quant-os-api:latest
ghcr.io/<owner>/quant-os-web:latest
ghcr.io/<owner>/quant-os-quant:latest
```

`<owner>` is automatically derived from `github.repository_owner` (lowercased).

---

## Deploy Flow

```
push to main
    │
    ├─► ci.yml ──► typecheck ──┐
    │             lint ────────┤
    │             build ───────┤  (parallel, build needs typecheck+lint)
    │             python-check ┘
    │
    └─► deploy.yml
            ├─► typecheck (gate) ──┐
            ├─► lint (gate) ───────┤
            ├─► python-check (gate)┘
            │
            └─► deploy job
                    ├─ Build & push API image
                    ├─ Build & push Web image
                    ├─ Build & push Quant image
                    ├─ SSH → VPS → docker-compose pull + up
                    └─ Health check: GET /api/health
```

> **PRs never trigger a deploy.** The `deploy.yml` workflow is scoped to `push: branches: [main]` only.
