#!/usr/bin/env bash
# Recover the tested boot payload and modules from this board's pinned release.
set -euo pipefail
image=$1 out=$2 profile=$3
lock="$profile/profile.json"
version=$(jq -er '.kernel.version' "$lock")
dtb=$(jq -er '.kernel.snapshot.base_dtb' "$lock")
printf '%s  %s\n' "$(jq -er '.kernel.snapshot.base_dtb_sha256' "$lock")" "$profile/$dtb" | sha256sum --check
work=$(mktemp -d)
loop=
cleanup() {
    if mountpoint -q "$work/system"; then umount "$work/system"; fi
    if mountpoint -q "$work/boot"; then umount "$work/boot"; fi
    if [[ -n $loop ]]; then losetup -d "$loop"; fi
    rmdir "$work"/{boot,system} "$work"
}
trap cleanup EXIT
mkdir -p "$work"/{boot,system} "$out"
loop=$(losetup --find --show --read-only --partscan "$image")
udevadm settle
mount -o ro,noload "${loop}p1" "$work/boot"
mount -t btrfs -o ro,rescue=nologreplay "${loop}p2" "$work/system"
jq -e --arg v "$version" --arg hash "$(jq -er '.kernel.sha256' "$lock")" \
    '.device == "oec" and .kernel.version == $v and .kernel.sha256 == $hash' "$work/system/etc/apioai-release.json" >/dev/null
release="$version-rk35xx-ophub"
tar -C "$work/boot" -czf "$out/boot-$release.tar.gz" \
    "config-$release" "initrd.img-$release" "System.map-$release" "uInitrd-$release" "vmlinuz-$release"
# remake recreates flat .ko aliases. Archive only original module files and depmod tables.
(
    cd "$work/system/lib/modules"
    find "$release" -maxdepth 1 -type f -name 'modules.*' -print0 |
        tar -czf "$out/modules-$release.tar.gz" "$release/kernel" --null -T -
)
tar -C "$profile" -czf "$out/dtb-rockchip-$release.tar.gz" "$dtb"
