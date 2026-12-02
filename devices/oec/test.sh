#!/usr/bin/env bash
set -euo pipefail
image=$1
browser="${RUNNER_TEMP:-/tmp}/apioai-browser"
npm install --prefix "$browser" --ignore-scripts --no-audit --no-fund playwright-core@1.65.1
export PLAYWRIGHT_BROWSERS_PATH="$browser/browsers"
"$browser/node_modules/.bin/playwright-core" install --with-deps --only-shell chromium
sudo apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=25 -o Acquire::https::Timeout=25 install -y --no-install-recommends ndisc6 fonts-noto-cjk
sudo env NODE_PATH="$browser/node_modules" PLAYWRIGHT_BROWSERS_PATH="$PLAYWRIGHT_BROWSERS_PATH" \
    OEC_UI_SHOTS="${RUNNER_TEMP:-/tmp}/apioai-ui/oec" \
    unshare --mount --net --pid --uts --fork --kill-child timeout --kill-after=15s 12m bash devices/oec/verify-compose.sh "$image"
