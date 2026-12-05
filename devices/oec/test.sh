#!/usr/bin/env bash
set -euo pipefail
image=$1
browser="${RUNNER_TEMP:-/tmp}/apioai-browser"
npm install --prefix "$browser" --ignore-scripts --no-audit --no-fund playwright-core@1.65.1
export PLAYWRIGHT_BROWSERS_PATH="$browser/browsers"
"$browser/node_modules/.bin/playwright-core" install --only-shell chromium
# Hosted runners already supply most browser libraries. Use the installed ones
# when Chromium launches, even while an Ubuntu package mirror is synchronizing.
if ! node -e 'require(process.argv[1]).chromium.launch({args:["--no-sandbox"]}).then(b => b.close()).catch(e => { console.error(e); process.exit(1) })' "$browser/node_modules/playwright-core"; then
    "$browser/node_modules/.bin/playwright-core" install-deps chromium
fi
sudo apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=25 -o Acquire::https::Timeout=25 install -y --no-install-recommends ndisc6 fonts-noto-cjk
# Serve the actual release downloads in the isolated router network.
version=$(jq -r '.theme.version | split("-r")[0]' devices/oec/profile.json)
packs=$(mktemp -d)
trap 'rm -rf "$packs"' EXIT
for name in liquid-glass glassmorphism neumorphism; do
    curl -fLsS --retry 3 "https://github.com/mwyou/apioai-wrt-ui/releases/download/v$version/apioai-$name.tar" -o "$packs/apioai-$name.tar"
done
sudo env OEC_STYLE_VERSION="$version" OEC_STYLE_PACKS="$packs" NODE_PATH="$browser/node_modules" PLAYWRIGHT_BROWSERS_PATH="$PLAYWRIGHT_BROWSERS_PATH" \
    OEC_UI_SHOTS="${RUNNER_TEMP:-/tmp}/apioai-ui/oec" \
    unshare --mount --net --pid --uts --fork --kill-child timeout --kill-after=15s 12m bash devices/oec/verify-compose.sh "$image"
