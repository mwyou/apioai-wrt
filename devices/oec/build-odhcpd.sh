#!/usr/bin/env bash
set -euo pipefail

profile=$(cd "$(dirname "$0")" && pwd)
lock="$profile/profile.json"
archive=$1
destination=$2
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

version=$(jq -er '.odhcpd.version' "$lock")
fix=$(jq -er '.odhcpd.upstream_fix' "$lock")
patch="$profile/odhcpd-recvmsg.patch"
grep -q "^From $fix " "$patch"
bash "$profile/../../scripts/checkout-source.sh" "$lock" base_recipes "$work/base"
recipe="$work/base/package/network/services/odhcpd"
grep -qx 'PKG_RELEASE:=1' "$recipe/Makefile"
sed -i "s/^PKG_RELEASE:=1$/PKG_RELEASE:=${version##*-r}/" "$recipe/Makefile"
install -Dm0644 "$patch" "$recipe/patches/100-leave-recvmsg-loop-on-error.patch"

mkdir "$work/sdk"
cd "$work/sdk"
tar --zstd -xf "$archive" --strip-components=1
printf 'src-link base %s\n' "$work/base/package" > feeds.conf
./scripts/feeds update base
./scripts/feeds install -p base odhcpd-ipv6only
cat > .config <<'EOF'
# CONFIG_ALL is not set
# CONFIG_ALL_KMODS is not set
# CONFIG_ALL_NONSHARED is not set
# CONFIG_SIGNED_PACKAGES is not set
CONFIG_PACKAGE_odhcpd-ipv6only=m
EOF
make defconfig
make -j"$(nproc)" package/feeds/base/odhcpd/compile V=s
install -m0644 "bin/packages/aarch64_generic/base/odhcpd-ipv6only-$version.apk" "$destination/"
