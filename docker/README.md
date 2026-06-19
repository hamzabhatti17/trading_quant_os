# 🐳 Quant-OS Docker Infrastructure

This directory contains the production and development Docker infrastructure for the **quant-os monorepo**. It is optimized for lightweight, secure, and production-grade deployment on a single VPS (e.g., Hetzner CX21 with 4GB RAM) while providing a robust, hot-reloaded local development workflow.

---

## 🏗️ Architecture Overview

The system runs on a shared, isolated bridge network called `quant-os-network`.

```mermaid
graph TD
    %% Clients
    Browser[🌐 Client Browser]
    WSClient[🔌 WebSocket Client]

    %% Infrastructure & Proxy
    Nginx[🔒 Nginx Reverse Proxy / Port 80 & 443]

    %% Network Boundary
    subgraph quant-os-network [Isolated Bridge Network]
        %% Backend App
        API[🟢 Node.js API / Port 3001]
        
        %% Frontend App
        Web[🔵 Next.js Web App / Port 3000]
        
        %% Quantitative App
        Quant[🐍 Python Quant Engine / Port 8000]

        %% Data Store
        Postgres[(🗄️ TimescaleDB / Port 5432)]
        Redis[(⚡ Redis Cache & Queue / Port 6379)]
    end

    %% Routing Flow
    Browser -->|/| Nginx
    WSClient -->|/socket.io| Nginx
    Browser -->|/api| Nginx
    
    Nginx -->|Proxy| Web
    Nginx -->|Proxy / WS| API
    
    %% Service Connections
    API --> Postgres
    API --> Redis
    Quant --> Postgres
    Quant --> Redis
```

---

## 🗄️ Services & Component Details

### 1. Database (`postgres`)
* **Image**: `timescale/timescaledb:latest-pg16`
* **Features**: TimescaleDB extension pre-installed on top of PostgreSQL 16 (optimized for time-series market data).
* **Security**: Credentials loaded from host `.env` file. Runs on a dedicated persistent named volume `postgres_data`.
* **Healthcheck**: Uses `pg_isready` (runs every 10s; 5 retries max) to guarantee dependants do not launch prematurely.

### 2. Cache & Message Queue (`redis`)
* **Image**: `redis:7-alpine`
* **Command Override**: `redis-server --maxmemory 256mb --maxmemory-policy allkeys-lru --save 60 1`
  * Tailored for a **4GB RAM VPS** to cap memory overhead at 256MB.
  * Uses Least Recently Used (`allkeys-lru`) policy to automatically evict old cached keys when full.
  * Auto-saves changes to disk if 1 key changes in 60s.
* **Volume**: `redis_data` mounted for data persistence.

### 3. API Service (`api`)
* **Image**: Multi-stage `node:20-alpine` utilizing `pnpm`.
* **Flow**:
  1. `deps`: Installs packages using lockfile.
  2. `builder`: Copies source, builds TypeScript codebase, and prunes development dependencies.
  3. `runner`: Runs as a non-root user (`nodejs`) on Port `3001` for security.
* **Dev Override**: Volume mounts `./apps/api` to `/app` with hot-reloading active.

### 4. Web Service (`web`)
* **Image**: Multi-stage `node:20-alpine` utilizing `pnpm`.
* **Flow**:
  1. `deps`: Installs frontend packages.
  2. `builder`: Builds the Next.js production build (`output: 'standalone'`).
  3. `runner`: Copies the standalone Node server and static directories. Runs under a secure non-root `nextjs` user on Port `3000`.

### 5. Python Quant Engine (`quant`)
* **Image**: `python:3.11-slim` with `gcc` and `libpq-dev` compiled for PostgreSQL connectivity (`psycopg2`).
* **Runner**: Runs under non-root `appuser` using `uvicorn` on Port `8000`.
* **Dev Override**: Volume mounts `./apps/quant` for live Python code changes.

### 6. Reverse Proxy (`nginx`)
* **Image**: `nginx:alpine`
* **Features**:
  * Configures Gzip compression for static files.
  * Connects directly to upstream Node servers using stable keepalive connections.
  * Directs `/api` and `/socket.io` (with WebSocket upgrade protocol headers) to the API service.
  * Directs all other requests to the Next.js Frontend.
  * Pre-configured (commented block) for Let's Encrypt SSL/TLS certs.

---

## 🔒 Security Best Practices Implemented

* **Secrets Management**: No secrets or credentials are hardcoded. All database credentials, URLs, and environments are loaded through `env_file: .env`.
* **Non-Root Execution**: Every service is configured with non-root permissions.
  * `api` runs as user `nodejs`.
  * `web` runs as user `nextjs`.
  * `quant` runs as user `appuser`.
* **Zero Host Pollution**: Host folders are isolated, and in local development, container `/app/node_modules` is protected from being overridden by using anonymous volumes.

---

## 🚀 Execution & Command Reference

### Local Development (With Hot Reloading)
To launch the full suite in development mode (exposes database, cache, and app ports directly, with file-system mirroring for live updates):

```bash
# Start all services except nginx (exposes 3000, 3001, 8000, 5432, 6379 directly)
docker compose -f docker/docker-compose.yml -f docker/docker-compose.dev.yml up --build
```

### Production Deployment (Single VPS)
Create your production `.env` file in the root workspace, then spin up the entire cluster behind Nginx:

```bash
# Start in background
docker compose -f docker/docker-compose.yml up -d
```

### Useful Diagnostics
```bash
# View live logs
docker compose -f docker/docker-compose.yml logs -f

# Check container health status
docker compose -f docker/docker-compose.yml ps
```
