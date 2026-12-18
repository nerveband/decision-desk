#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "[check] 1/2 TypeScript typecheck"
npm run typecheck

echo "[check] 2/2 unit tests"
npm test
