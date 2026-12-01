#!/usr/bin/env bash
# Start FITMIND on macOS or Linux: ./start-fitmind.sh
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then echo; echo "  Please install Node.js 22 or newer from https://nodejs.org"; echo; exit 1; fi
exec node scripts/start.mjs
