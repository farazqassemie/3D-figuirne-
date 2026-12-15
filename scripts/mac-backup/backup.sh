#!/bin/bash
# Downloads a backup of the live DIY by 3DHQ site to this Mac, at most once
# every 2 days, and keeps ONE copy (the new one replaces the old one only after
# it has downloaded completely and been checked).
#
# The admin token is read from the macOS Keychain (item "diy3dhq-backup"),
# never from this file. Installed copy lives in ~/DIY-3DHQ-Backup/.
set -u
umask 077   # backup files readable only by this Mac user
DIR="$HOME/DIY-3DHQ-Backup"
SITE="${DIY_BACKUP_SITE:-https://diyscan.3dheadquarter.com}"
OUT="$DIR/latest-backup.tar.gz"
PART="$DIR/.download.part"
STAMP="$DIR/.last-success"
LOG="$DIR/backup.log"
EVERY=$((2 * 24 * 3600 - 3600))   # 2 days (minus 1 hour of slack)

mkdir -p "$DIR"
log() { echo "$(date '+%Y-%m-%d %H:%M') $*" >> "$LOG"; }

if [ "${1:-}" != "--now" ] && [ -f "$STAMP" ]; then
  last=$(cat "$STAMP" 2>/dev/null || echo 0)
  [ $(( $(date +%s) - last )) -lt "$EVERY" ] && exit 0
fi

TOKEN="${DIY_BACKUP_TOKEN:-$(security find-generic-password -s diy3dhq-backup -w 2>/dev/null)}"   # env only for testing
if [ -z "$TOKEN" ]; then log "FAILED: no admin token in Keychain (item diy3dhq-backup)"; exit 1; fi

rm -f "$PART"
code=$(curl -sS --max-time 3600 --retry 2 -o "$PART" -w '%{http_code}' \
  -H @<(printf 'x-admin-token: %s\n' "$TOKEN") "$SITE/api/admin/backup" 2>>"$LOG")
unset TOKEN
if [ "$code" != "200" ]; then log "FAILED: site answered $code"; rm -f "$PART"; exit 1; fi
if ! tar -tzf "$PART" >/dev/null 2>&1 || ! tar -tzf "$PART" | grep -q '^\./jobs/'; then
  log "FAILED: download was incomplete or empty, old backup kept"; rm -f "$PART"; exit 1
fi
mv -f "$PART" "$OUT"
date +%s > "$STAMP"
log "OK: $(du -h "$OUT" | cut -f1) saved to $OUT"
# Keep the log short.
tail -n 200 "$LOG" > "$LOG.tmp" && mv -f "$LOG.tmp" "$LOG"
