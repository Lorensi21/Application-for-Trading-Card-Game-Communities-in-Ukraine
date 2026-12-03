#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f server/.env ]; then
  cp server/.env.example server/.env
  echo "Created server/.env from server/.env.example"
fi
if [ ! -f client/.env ]; then
  cp client/.env.example client/.env
  echo "Created client/.env from client/.env.example"
fi

npm install
npm install --prefix server
npm install --prefix client

# npm 11+ can block native install scripts until they are approved.
if npm install-scripts --help >/dev/null 2>&1; then
  (cd server && npm install-scripts approve bcrypt esbuild fsevents sharp >/dev/null 2>&1 || true)
  (cd server && npm rebuild bcrypt sharp esbuild >/dev/null 2>&1 || true)
  (cd client && npm install-scripts approve esbuild fsevents >/dev/null 2>&1 || true)
  (cd client && npm rebuild esbuild >/dev/null 2>&1 || true)
fi

npm run migrate --prefix server
npm run seed --prefix server

echo ""
echo "KOLODA is ready. Start it with: npm run dev"
echo "Catalog:      http://localhost:5173"
echo "API health:   http://localhost:4000/api/health"
