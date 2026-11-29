#!/bin/zsh
# Firestone Time Clock — nightly backup (Mac mini)
# Copies every table (CSV), every staff signature (PNG) and every stored file
# from Supabase to ~/FirestoneBackups, then mirrors that folder to Google Drive.
# The backup key is read from the macOS Keychain (service "firestone-backup").
set -u
FN="${BACKUP_FN:-https://fpznvqaocodydvlelkwc.supabase.co/functions/v1/backup}"
BASE="$HOME/FirestoneBackup"            # program + log + config
LOCAL="$HOME/FirestoneBackups"          # the backup data itself
LOG="$BASE/backup.log"
[[ -f "$BASE/config" ]] && source "$BASE/config"   # may set GDRIVE_DIR
mkdir -p "$BASE"
log() { print -r -- "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$LOG"; }

KEY=$(security find-generic-password -s firestone-backup -a backup -w 2>/dev/null) || { log "FAIL no backup key in Keychain"; exit 1; }
DAY=$(date +%F)
DEST="$LOCAL/daily/$DAY"
mkdir -p "$DEST" "$LOCAL/files"

MANIFEST=$(curl -fsS --max-time 120 -H "x-backup-key: $KEY" "$FN") || { log "FAIL could not reach Supabase (manifest)"; curl -fsS --max-time 30 -G -H "x-backup-key: $KEY" --data-urlencode "report=FAIL could not get file list" "$FN" >/dev/null 2>&1; exit 1; }

ok=0; skip=0; bad=0
while IFS=$'\t' read -r rel url; do
  [[ -z "$rel" || "$rel" == *..* || "$rel" == /* ]] && continue
  case "$rel" in
    files/*)  out="$LOCAL/$rel"; [[ -s "$out" ]] && { ((skip++)); continue; } ;;   # files never change
    tables/*) out="$DEST/$rel" ;;
    *) continue ;;
  esac
  mkdir -p "${out:h}"
  if [[ "$url" == "$FN"* ]]; then
    curl -fsS --max-time 300 -H "x-backup-key: $KEY" -o "$out.part" "$url"
  else
    curl -fsS --max-time 300 -o "$out.part" "$url"     # signed storage link, no key sent
  fi
  if [[ $? -eq 0 && -f "$out.part" ]]; then mv "$out.part" "$out"; ((ok++)); else rm -f "$out.part"; ((bad++)); log "FAIL $rel"; fi
done <<< "$MANIFEST"

# Google Drive copy (Google Drive for desktop must be running and signed in)
if [[ -z "${GDRIVE_DIR:-}" ]]; then
  GDRIVE_DIR=$(ls -d "$HOME"/Library/CloudStorage/GoogleDrive-*/"My Drive" 2>/dev/null | head -1)
fi
if [[ -n "${GDRIVE_DIR:-}" && -d "$GDRIVE_DIR" ]]; then
  if rsync -a "$LOCAL/" "$GDRIVE_DIR/Firestone Backups/"; then gd="Google Drive ok"; else gd="Google Drive FAILED"; ((bad++)); fi
else
  gd="Google Drive folder not found"; ((bad++))
fi

SUMMARY="$([[ $bad -eq 0 ]] && echo OK || echo PARTIAL) downloaded=$ok unchanged=$skip failed=$bad; $gd; $(du -sh "$LOCAL" 2>/dev/null | cut -f1) on Mac"
log "$SUMMARY local=$DEST"
curl -fsS --max-time 30 -G -H "x-backup-key: $KEY" --data-urlencode "report=$SUMMARY" "$FN" >/dev/null 2>&1 || true
tail -n 1000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
[[ $bad -eq 0 ]]
