#!/bin/bash
# Let WebHand talk to the Ollama app on macOS, and keep it that way after a reboot.
#
#   bash scripts/setup-ollama-macos.sh               install
#   bash scripts/setup-ollama-macos.sh --uninstall   undo
#   --id <extension id>   for a copy of WebHand with another ID (the Chrome Web Store one)
#   --open-at-login       also open Ollama at every login, after the setting is in place
#
# `launchctl setenv` is forgotten at logout, so this installs a LaunchAgent that sets
# OLLAMA_ORIGINS at every login. No sudo, nothing outside your account.
set -euo pipefail

ID="caagdkfkiinfockkpbipchehohbgaclp" # WebHand's fixed ID, see extension-key.json
LABEL="com.webhand.ollama-origins"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"
ACTION=install
OPEN_AT_LOGIN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --uninstall) ACTION=uninstall ;;
    --open-at-login) OPEN_AT_LOGIN=1 ;;
    --id) ID="${2:-}"; if [ $# -gt 1 ]; then shift; fi ;;
    -h | --help) sed -n '2,10s/^# \{0,1\}//p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)" >&2; exit 2 ;;
  esac
  shift
done

if [ "$(uname -s)" != "Darwin" ]; then
  echo "This script is for macOS. For Windows and Linux see the README." >&2
  exit 1
fi
if ! [[ "$ID" =~ ^[a-p]{32}$ ]]; then
  echo "Not a Chrome extension ID: \"$ID\" (32 letters, a to p)" >&2
  exit 2
fi
ORIGIN="chrome-extension://$ID"

if [ "$ACTION" = uninstall ]; then
  if [ ! -f "$PLIST" ]; then
    echo "Nothing to remove: $PLIST does not exist."
    exit 0
  fi
  # Only take back a value this script set.
  current="$(launchctl getenv OLLAMA_ORIGINS || true)"
  if [ -n "$current" ] && grep -qF "\"$current\"" "$PLIST"; then launchctl unsetenv OLLAMA_ORIGINS; fi
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  echo "Removed $PLIST."
  echo "Quit and reopen Ollama to apply. If you want it to start at login, add it in"
  echo "System Settings > General > Login Items."
  exit 0
fi

previous="$(launchctl getenv OLLAMA_ORIGINS || true)"
if [ -n "$previous" ] && [ "$previous" != "$ORIGIN" ]; then
  echo "Note: OLLAMA_ORIGINS was \"$previous\". It is now only WebHand."
fi

COMMAND="/bin/launchctl setenv OLLAMA_ORIGINS \"$ORIGIN\""
if [ "$OPEN_AT_LOGIN" = 1 ]; then COMMAND="$COMMAND; /usr/bin/open -a Ollama"; fi

mkdir -p "$(dirname "$PLIST")"
cat > "$PLIST" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>-c</string>
    <string>$COMMAND</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
XML
chmod 644 "$PLIST"

# Loading it runs it once now, too. Replace an earlier version first.
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
launchctl bootstrap "$DOMAIN" "$PLIST"

echo "Installed $PLIST"
if [ "$OPEN_AT_LOGIN" = 1 ]; then
  echo "At every login it sets OLLAMA_ORIGINS=$ORIGIN, then opens Ollama."
else
  echo "At every login it sets OLLAMA_ORIGINS=$ORIGIN. It does not open Ollama."
fi
echo
echo "Two things to do yourself:"
echo "  1. If Ollama is running now, quit it from the menu bar and open it again."
echo "  2. REMOVE OLLAMA FROM LOGIN ITEMS: System Settings > General > Login Items."
echo "     Otherwise it may start before the setting is in place, and block WebHand."
if [ "$OPEN_AT_LOGIN" = 0 ]; then
  echo "     To have Ollama open at login, run this again with --open-at-login instead."
fi
echo
echo "To undo: bash \"$0\" --uninstall"
