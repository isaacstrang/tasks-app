#!/bin/zsh
# Puts the connector address on the clipboard. Prints nothing secret.
# The address contains the key, so treat the clipboard like a password.
set -e
PROJECT="vault-capture-xuwf"
KEY="$(firebase functions:secrets:access CAPTURE_KEY --project "$PROJECT" 2>/dev/null | grep -oE "^[0-9a-f]{64}$" | head -1)"
if [ -z "$KEY" ]; then
  echo "Could not read CAPTURE_KEY. Is firebase logged in?" >&2
  exit 1
fi
printf 'https://us-central1-%s.cloudfunctions.net/capture/mcp/%s' "$PROJECT" "$KEY" | pbcopy
echo "Connector address copied to clipboard."
