#!/bin/zsh
# Installs the Firestone nightly backup on this Mac (run once, as the logged-in user):
#   curl -fsSL https://raw.githubusercontent.com/sungdopae-del/firestone-timeclock/main/backup/install.sh | zsh
#  1. copies backup.sh to ~/FirestoneBackup
#  2. creates a random backup key in the macOS Keychain (if none yet) and prints ONLY its SHA-256
#  3. schedules it every night at 2:15 AM with launchd
set -eu
RAW="https://raw.githubusercontent.com/sungdopae-del/firestone-timeclock/main/backup"
BASE="$HOME/FirestoneBackup"
mkdir -p "$BASE" "$HOME/FirestoneBackups"
curl -fsSL "$RAW/backup.sh" -o "$BASE/backup.sh"
chmod 700 "$BASE/backup.sh"

if ! security find-generic-password -s firestone-backup -a backup >/dev/null 2>&1; then
  security add-generic-password -s firestone-backup -a backup -l "Firestone backup key" -w "$(openssl rand -hex 32)"
fi
HASH=$(security find-generic-password -s firestone-backup -a backup -w | tr -d '\n' | shasum -a 256 | cut -d' ' -f1)

PLIST="$HOME/Library/LaunchAgents/com.firestone.backup.plist"
mkdir -p "${PLIST:h}"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.firestone.backup</string>
  <key>ProgramArguments</key><array><string>/bin/zsh</string><string>$BASE/backup.sh</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>2</integer><key>Minute</key><integer>15</integer></dict>
  <key>StandardOutPath</key><string>$BASE/launchd.out</string>
  <key>StandardErrorPath</key><string>$BASE/launchd.err</string>
</dict></plist>
EOF
launchctl bootout gui/$(id -u) "$PLIST" 2>/dev/null || true
launchctl bootstrap gui/$(id -u) "$PLIST"

echo
echo "Google Drive folder:"; ls -d "$HOME"/Library/CloudStorage/GoogleDrive-*/"My Drive" 2>/dev/null || echo "  (none yet: install Google Drive for desktop and sign in)"
echo
echo "=================================================================="
echo " Send this line to Claude (it is a fingerprint, NOT the secret key):"
echo " BACKUP-HASH $HASH"
echo "=================================================================="
echo "Leave this window open. The first backup starts by itself as soon as Claude registers it."
FN="https://fpznvqaocodydvlelkwc.supabase.co/functions/v1/backup"
KEY=$(security find-generic-password -s firestone-backup -a backup -w)
for i in {1..180}; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 -G -H "x-backup-key: $KEY" --data-urlencode "report=installed on $(scutil --get ComputerName 2>/dev/null)" "$FN")
  [[ "$code" == "200" ]] && break
  sleep 10
done
if [[ "$code" != "200" ]]; then echo "Not registered yet. Tell Claude; you can close this window."; exit 0; fi
echo "Registered. Running the first backup now (if macOS asks to allow access to Google Drive, click Allow)..."
launchctl kickstart -k gui/$(id -u)/com.firestone.backup
for i in {1..60}; do sleep 5; grep -q "local=" "$BASE/backup.log" 2>/dev/null && break; done
echo; tail -n 1 "$BASE/backup.log" 2>/dev/null
echo "Done. Backups run every night at 2:15 AM. Files: ~/FirestoneBackups and Google Drive > Firestone Backups"
