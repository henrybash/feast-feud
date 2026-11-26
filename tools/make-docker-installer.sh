#!/usr/bin/env bash
# Builds dist/thanksgiving-docker.sh: one file that installs and starts the app in Docker
# on a Linux machine. Copy it over (scp) and run:  bash thanksgiving-docker.sh
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
OUT=dist/thanksgiving-docker.sh
FILES=(package.json package-lock.json server.js feud-engine.js feud-default.js public
       booth-server.js store.js mail.js galleries.js booth-pc
       Dockerfile docker-compose.yml .dockerignore README.md Start-Reunion.bat)
tr -d '\r' < tools/installer-head.sh > "$OUT"
tar -czf - "${FILES[@]}" | base64 >> "$OUT"
chmod +x "$OUT" 2>/dev/null || true
echo "Built $OUT ($(wc -c < "$OUT") bytes)"
