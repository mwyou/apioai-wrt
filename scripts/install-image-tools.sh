#!/usr/bin/env bash
set -euo pipefail
RUNNER_TEMP=${RUNNER_TEMP:-${TMPDIR:-/tmp}}
# Use a signed HTTPS archive directly. The runner's rotating mirror proxy
# can fail partway through the split linux-firmware downloads.
apt_options=(-o "Dir::Etc::sourcelist=$RUNNER_TEMP/oec-ubuntu.list" -o Dir::Etc::sourceparts=- -o Acquire::Retries=2 -o Acquire::https::Timeout=25)
packages=(btrfs-progs dosfstools gdisk parted pigz u-boot-tools libelf-dev libncurses-dev gawk gettext
  rsync unzip zstd uuid-runtime device-tree-compiler kmod linux-firmware qemu-user-static iproute2 udhcpc)
fetched=false
for mirror in https://azure.archive.ubuntu.com/ubuntu https://archive.ubuntu.com/ubuntu; do
  for suite in noble noble-updates noble-security; do
    echo "deb [signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] $mirror $suite main universe multiverse restricted"
  done > "$RUNNER_TEMP/oec-ubuntu.list"
  if sudo timeout 5m apt-get "${apt_options[@]}" update -qq && \
    sudo timeout 7m apt-get "${apt_options[@]}" --download-only install -y --no-install-recommends --no-upgrade "${packages[@]}"; then fetched=true; break; fi
done
[[ "$fetched" == true ]]
sudo apt-get "${apt_options[@]}" --no-download install -y --no-install-recommends --no-upgrade "${packages[@]}"
