#!/bin/bash
# =============================================================================
# quant-os — Automated PostgreSQL Backup Script
# =============================================================================
# Usage:
#   ./scripts/backup.sh
#
# Environment variables (set in shell or sourced from .env):
#   POSTGRES_DB       — database name   (default: quant_os)
#   POSTGRES_USER     — database user   (default: postgres)
#   RETENTION_DAYS    — days to keep    (default: 30)
#   B2_BUCKET         — Backblaze B2 bucket name (optional; skipped if unset)
#
# Cron (add to VPS crontab):
#   0 1 * * * /opt/quant-os/scripts/backup.sh >> /var/log/quant-backup.log 2>&1
# =============================================================================

set -euo pipefail

# ── Configuration ─────────────────────────────────────────────────────────────
DB_CONTAINER="${DB_CONTAINER:-quant-os-postgres-1}"
BACKUP_DIR="${BACKUP_DIR:-/opt/quant-os/backups}"
DB_NAME="${POSTGRES_DB:-quant_os}"
DB_USER="${POSTGRES_USER:-postgres}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
MIN_BACKUP_BYTES=1024   # 1 KB — anything smaller is considered a failed dump

# ── Helpers ───────────────────────────────────────────────────────────────────
log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"
}

error() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] ERROR: $*" >&2
}

# ── Ensure backup directory exists ────────────────────────────────────────────
mkdir -p "$BACKUP_DIR"

# ── Create timestamped backup ─────────────────────────────────────────────────
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
FILENAME="${BACKUP_DIR}/quant_os_${TIMESTAMP}.sql.gz"

log "Starting backup → ${FILENAME}"

# Run pg_dump inside the running Postgres container and compress on the fly.
# pg_dump is safe to run against a live database.
if ! docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" "$DB_NAME" | gzip > "$FILENAME"; then
  error "pg_dump failed — removing incomplete file."
  rm -f "$FILENAME"
  exit 1
fi

# ── Verify backup is not empty / corrupt ──────────────────────────────────────
FILESIZE=$(stat -c%s "$FILENAME" 2>/dev/null || stat -f%z "$FILENAME" 2>/dev/null || echo 0)

if [ "$FILESIZE" -lt "$MIN_BACKUP_BYTES" ]; then
  error "Backup file is suspiciously small (${FILESIZE} bytes < ${MIN_BACKUP_BYTES} bytes). Removing."
  rm -f "$FILENAME"
  exit 1
fi

# ── Rotate old backups ────────────────────────────────────────────────────────
log "Removing backups older than ${RETENTION_DAYS} days…"
find "$BACKUP_DIR" -name "*.sql.gz" -mtime +"$RETENTION_DAYS" -delete

# ── Summary ───────────────────────────────────────────────────────────────────
HUMAN_SIZE=$(du -sh "$FILENAME" | cut -f1)
TOTAL=$(ls "$BACKUP_DIR"/*.sql.gz 2>/dev/null | wc -l)

log "Backup complete: ${FILENAME} (${HUMAN_SIZE})"
log "Total backups retained: ${TOTAL}"

# ── Optional: upload to Backblaze B2 ─────────────────────────────────────────
if [ -n "${B2_BUCKET:-}" ]; then
  log "Uploading to Backblaze B2 bucket: ${B2_BUCKET}…"
  if command -v b2 &>/dev/null; then
    b2 upload-file "$B2_BUCKET" "$FILENAME" "quant-os/$(basename "$FILENAME")"
    log "B2 upload complete."
  else
    error "b2 CLI not found — skipping cloud upload. Install with: pip install b2"
  fi
else
  log "B2_BUCKET not set — skipping cloud upload."
fi

log "Done."
