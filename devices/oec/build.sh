#!/usr/bin/env bash
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo"
profile="$repo/devices/oec"
lock="$profile/profile.json"
kernel=$(jq -er '.kernel.version' "$lock")
[[ $kernel =~ ^6\.12\.[0-9]+$ ]]
board=$(jq -er '.board' "$lock")
commit=$(git rev-parse HEAD)
work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/apioai-oec.XXXXXX")
packager="$work/ophub"
builder="$work/imagebuilder"
echo "Build directory: $work"

bash scripts/install-image-tools.sh
bash scripts/checkout-source.sh "$lock" packager "$packager"
git -C "$packager" apply --check "$profile/packager.patch"
git -C "$packager" apply "$profile/packager.patch"
cp scripts/checkout-source.sh "$packager/"
cp "$lock" "$packager/profile.json"
cp "$profile/"{dockerd,led,rockchip-update}.patch "$profile/configure-luci.py" "$packager/"
dtc -@ -I dts -O dtb -o "$packager/oec-front-led.dtbo" "$profile/front-led.dts"
cp -a "$profile/files" "$packager/apioai-files"
jq --arg commit "$commit" '. + {project:"apioai-wrt", device:"oec", commit:$commit}' "$lock" > "$packager/apioai-files/etc/apioai-release.json"

model="$packager/make-openwrt/openwrt-files/common-files/etc/model_database.conf"
awk -F: -v board="$board" '{ name=$14; gsub(/^[[:space:]]+|[[:space:]]+$/, "", name); if (name==board) print }' "$model" > "$work/model"
[[ $(wc -l < "$work/model") == 1 ]]
install -m 0644 "$work/model" "$model"

kernel_repo=$(jq -er '.kernel.repository' "$lock")
tag=$(jq -er '.kernel.tag' "$lock")
digest=$(jq -er '.kernel.sha256' "$lock")
[[ $digest =~ ^[0-9a-f]{64}$ && $tag == kernel_rk35xx ]]
cache="$packager/make-openwrt/kernel/rk35xx"
mkdir -p "$cache"
if jq -e '.kernel.snapshot' "$lock" >/dev/null; then
    image=$(jq -er '.kernel.snapshot.asset' "$lock")
    gh release download "$(jq -er '.kernel.snapshot.tag' "$lock")" --repo "$(jq -er '.kernel.snapshot.repository' "$lock")" --pattern "$image" --dir "$work"
    printf '%s  %s\n' "$(jq -er '.kernel.snapshot.sha256' "$lock")" "$work/$image" | sha256sum --check
    gzip -dc "$work/$image" | dd of="$work/kernel-source.img" conv=sparse status=none
    sudo bash "$profile/kernel-from-image.sh" "$work/kernel-source.img" "$cache/$kernel" "$profile"
    rm -f "$work/kernel-source.img" "$work/$image"
else
    gh release download "$tag" --repo "$kernel_repo" --pattern "$kernel.tar.gz" --dir "$work"
    printf '%s  %s\n' "$digest" "$work/$kernel.tar.gz" | sha256sum --check
    tar -xzf "$work/$kernel.tar.gz" -C "$cache"
fi
[[ -d "$cache/$kernel" ]]
bash "$profile/build-rootfs.sh" "$builder" "$packager" "$kernel"
(cd "$packager" && sudo ./remake -b "$board" -s 384/2560 -r "$kernel_repo" -k "$kernel" -a false -n apioai-wrt)

shopt -s nullglob
images=("$packager"/openwrt/out/*"${board}"_k"${kernel}"_*.img.gz)
[[ ${#images[@]} == 1 ]]
sudo bash "$profile/verify-image.sh" "${images[0]}" "$kernel" "$builder" "$packager/apioai-files"
sudo mv -- "${images[0]}" "results/apioai-wrt_oec_${board}_k${kernel}_${commit:0:10}.img.gz"
sudo chown -R "$(id -u):$(id -g)" results
cp "$builder"/packages/{luci-theme-apioai-wrt-ui,oec-luci-light}-*.apk results/
# GitHub Releases replaces tildes with dots when it names downloadable assets.
odhcpd_version=$(jq -er '.odhcpd.version' "$lock")
cp "$builder/packages/odhcpd-ipv6only-$odhcpd_version.apk" "results/odhcpd-ipv6only-${odhcpd_version//\~/.}.apk"
cp "$packager/apioai-files/etc/apioai-release.json" results/build-info.json
(cd results && sha256sum -- *.img.gz *.apk *.tar.gz *.json *.txt > SHA256SUMS)
