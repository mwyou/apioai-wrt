#!/usr/bin/env bash
# Check out the exact commit and paths recorded for this device.
set -euo pipefail
profile=$1
key=$2
dest=$3
source_info=$(jq -ce --arg key "$key" '.sources[$key]' "$profile")
repo=$(jq -er '.repository' <<< "$source_info")
commit=$(jq -er '.commit' <<< "$source_info")
[[ $repo =~ ^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$ && $commit =~ ^[0-9a-f]{40}$ ]]
paths=$(jq -er '.paths | select(length > 0) | .[]' <<< "$source_info")

git init --quiet "$dest"
git -C "$dest" remote add origin "https://github.com/$repo.git"
git -C "$dest" sparse-checkout set --no-cone --stdin <<< "$paths"
for attempt in 1 2 3; do
    if git -C "$dest" fetch --quiet --depth=1 --no-tags --filter=blob:none origin "$commit"; then break; fi
    [[ $attempt != 3 ]] || exit 1
    sleep "$((attempt * 3))"
done
git -C "$dest" checkout --quiet --detach FETCH_HEAD
[[ $(git -C "$dest" rev-parse HEAD) == "$commit" ]]
printf '%s @ %s\n' "$repo" "$commit"
