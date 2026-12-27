#!/usr/bin/env bash
set -euo pipefail

# Run from the project root
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
cd "$PROJECT_DIR"

git fetch origin main

LOCAL=$(git rev-parse HEAD)
REMOTE=$(git rev-parse origin/main)

if [ "$LOCAL" = "$REMOTE" ]; then
    echo "[$(date -Iseconds)] Already up to date. Nothing to do."
    exit 0
fi

echo "[$(date -Iseconds)] New commits detected. Pulling and rebuilding..."

git pull origin main

docker compose up --build -d

echo "[$(date -Iseconds)] Deploy finished."
