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

echo "Installed. Backup key SHA-256 (safe to share, not the key): $HASH"
echo "Google Drive folders found:"; ls -d "$HOME"/Library/CloudStorage/GoogleDrive-*/"My Drive" 2>/dev/null || echo "  (none — install/sign in to Google Drive for desktop)"
