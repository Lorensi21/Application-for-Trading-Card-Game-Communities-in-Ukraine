#!/usr/bin/env bash
# Builds the React client, bundles it with the server source and zip-deploys both to Azure App Service.
# Azure (Oryx) runs `npm install` and `npm run build` on Linux, so native modules (sharp, bcrypt) match the server.
#
# Usage: AZURE_APP_NAME=<app> [AZURE_RESOURCE_GROUP=koloda-rg] bash scripts/deploy-azure.sh
set -euo pipefail

APP_NAME="${AZURE_APP_NAME:?Set AZURE_APP_NAME to the App Service name}"
RESOURCE_GROUP="${AZURE_RESOURCE_GROUP:-koloda-rg}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

echo "Building the client…"
npm run build --prefix "$ROOT/client"

echo "Bundling…"
mkdir -p "$STAGE/app"
cp "$ROOT/server/package.json" "$ROOT/server/package-lock.json" "$ROOT/server/tsconfig.json" "$STAGE/app/"
cp -R "$ROOT/server/src" "$ROOT/server/assets" "$STAGE/app/"
cp -R "$ROOT/client/dist" "$STAGE/app/public"
(cd "$STAGE/app" && zip -qr "$STAGE/koloda.zip" .)
echo "Bundle size: $(du -h "$STAGE/koloda.zip" | cut -f1)"

echo "Deploying to $APP_NAME (Azure builds it, this takes a few minutes)…"
az webapp deploy --resource-group "$RESOURCE_GROUP" --name "$APP_NAME" --src-path "$STAGE/koloda.zip" --type zip --track-status true

echo "Done: https://$APP_NAME.azurewebsites.net"
