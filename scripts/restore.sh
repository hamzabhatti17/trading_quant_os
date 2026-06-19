#!/bin/bash
# =============================================================================
# quant-os — Database Restore Script
# =============================================================================
# Usage:
#   ./scripts/restore.sh <path-to-backup.sql.gz>
#
# Example:
#   ./scripts/restore.sh backups/quant_os_20250101_010000.sql.gz
#
# WARNING: This will DROP and RECREATE the database. All current data will be
#          lost. Run a fresh backup first if you need to preserve current state.
# =============================================================================

set -euo pipefail

# ── Helpers ───────────────────────────────────────────────────────────────────
log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"
}

error() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] ERROR: $*" >&2
}

# ── Argument validation ───────────────────────────────────────────────────────
if [ $# -lt 1 ]; then
  error "No backup file specified."
  echo "Usage: $0 <path-to-backup.sql.gz>"
  exit 1
fi

FILENAME="$1"

if [ ! -f "$FILENAME" ]; then
  error "Backup file not found: ${FILENAME}"
  exit 1
fi

# ── Configuration ─────────────────────────────────────────────────────────────
DB_CONTAINER="${DB_CONTAINER:-quant-os-postgres-1}"
DB_NAME="${POSTGRES_DB:-quant_os}"
DB_USER="${POSTGRES_USER:-postgres}"
COMPOSE_FILE="${COMPOSE_FILE:-docker/docker-compose.yml}"

log "============================================================"
log "  quant-os Database Restore"
log "  Source : ${FILENAME}"
log "  Target : ${DB_NAME} @ ${DB_CONTAINER}"
log "============================================================"
log "⚠  This will DESTROY all current data in '${DB_NAME}'."
read -r -p "    Type 'yes' to continue: " CONFIRM

if [ "$CONFIRM" != "yes" ]; then
  log "Restore cancelled."
  exit 0
fi

# ── Safety backup of current state ───────────────────────────────────────────
log "Creating safety backup of current database before restore…"
SAFETY_DIR="${BACKUP_DIR:-/opt/quant-os/backups}"
mkdir -p "$SAFETY_DIR"
SAFETY_FILE="${SAFETY_DIR}/pre_restore_$(date +%Y%m%d_%H%M%S).sql.gz"

if docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" "$DB_NAME" | gzip > "$SAFETY_FILE" 2>/dev/null; then
  log "Safety backup saved: ${SAFETY_FILE}"
else
  log "Warning: Could not create safety backup (database may be empty). Continuing…"
  rm -f "$SAFETY_FILE"
fi

# ── Stop dependent services (api + quant) ────────────────────────────────────
log "Stopping api and quant services…"
docker-compose -f "$COMPOSE_FILE" stop api quant || true

# ── Drop and recreate the database ───────────────────────────────────────────
log "Dropping database '${DB_NAME}'…"
docker exec "$DB_CONTAINER" psql -U "$DB_USER" -c "DROP DATABASE IF EXISTS \"${DB_NAME}\";"

log "Recreating database '${DB_NAME}'…"
docker exec "$DB_CONTAINER" psql -U "$DB_USER" -c "CREATE DATABASE \"${DB_NAME}\" OWNER \"${DB_USER}\";"

# ── Restore from backup ───────────────────────────────────────────────────────
log "Restoring from ${FILENAME}…"
zcat "$FILENAME" | docker exec -i "$DB_CONTAINER" psql -U "$DB_USER" "$DB_NAME"

# ── Restart services ──────────────────────────────────────────────────────────
log "Restarting api and quant services…"
docker-compose -f "$COMPOSE_FILE" start api quant

# ── Done ──────────────────────────────────────────────────────────────────────
log "Restore complete from ${FILENAME}"
log "Services restarted. Run 'docker-compose -f ${COMPOSE_FILE} ps' to verify."
