#!/bin/sh
# Nightly backup loop for the `backup` compose profile (runs in the pgvector image, so pg_dump matches the server).
# Each night at BACKUP_TIME (UTC, default 03:00) it writes, into /backups:
#   octavo-YYYY-MM-DD.sql.gz   plain SQL dump of the `octavo` database
#   files-YYYY-MM-DD.tar.gz    the uploads volume (STORAGE_DRIVER=fs)
# and deletes backups older than BACKUP_KEEP_DAYS (default 14).
set -eu

: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD must be set in .env}"
keep_days="${BACKUP_KEEP_DAYS:-14}"
at="${BACKUP_TIME:-03:00}"

export PGHOST=db PGUSER=octavo PGDATABASE=octavo PGPASSWORD="$POSTGRES_PASSWORD"

# Every step is checked explicitly: `set -e` does not apply inside a function called from `||`.
# Archives are written under a hidden .partial name and renamed only when complete.
run_backup() {
  day="$(date -u +%F)"
  sql="/backups/.octavo-$day.sql.gz.partial"
  files="/backups/.files-$day.tar.gz.partial"

  # pipefail is not POSIX: record pg_dump's failure in a marker file.
  rm -f /tmp/pg_dump.failed
  if ! { pg_dump --no-owner --no-privileges || touch /tmp/pg_dump.failed; } | gzip -6 > "$sql" \
    || [ -e /tmp/pg_dump.failed ]; then
    rm -f "$sql"
    echo "backup: database dump failed" >&2
    return 1
  fi

  if ! tar -czf "$files" -C /data/files .; then
    rm -f "$sql" "$files"
    echo "backup: archiving /data/files failed" >&2
    return 1
  fi

  mv "$sql" "/backups/octavo-$day.sql.gz" && mv "$files" "/backups/files-$day.tar.gz" || return 1
  find /backups -maxdepth 1 -type f \( -name 'octavo-*.sql.gz' -o -name 'files-*.tar.gz' \) \
    -mtime +"$keep_days" -delete
  echo "backup: wrote octavo-$day.sql.gz and files-$day.tar.gz"
}

trap 'exit 0' TERM INT

while :; do
  now="$(date -u +%s)"
  next="$(date -u -d "today $at" +%s)"
  [ "$next" -gt "$now" ] || next="$(date -u -d "tomorrow $at" +%s)"
  echo "backup: next run at $(date -u -d "@$next" '+%F %H:%M') UTC"
  # Sleep in the background so `docker stop` (SIGTERM) is handled immediately.
  sleep $((next - now)) &
  wait $!
  run_backup || true
done
