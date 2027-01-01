#!/usr/bin/env bash
# Builds one page's firmware/catalog.json with this commit's own tools, so each
# page is catalogued by the code it ships: the Pages workflow checks out every
# tagged commit (live, preview, ...) and runs that commit's copy of this script
# from inside it. A page is never built by another page's tools.
#
#   tools/build-page.sh PAGE OUT FW
# PAGE  'live' (the root page) or the page's tag or branch (preview, preview1, alpha, next)
# OUT   the page's firmware folder in the site (created)
# FW    fpvOS's release images, downloaded once by the workflow: FW/tags lists
#       the release tags, FW/<tag>/ holds each one's images and FW/cards/<tag>/
#       its VRX Pro SD card image, listed at its address on the release's page (a
#       plain link: it needs no copy in the site, as an image a page downloads does)
#
# The live page lists every release, newest first, unless its commit has
# tools/live-catalog.json: {"releases": []} lists none, {"catalog": URL} links
# a catalog elsewhere (as tools/<page>-catalog.json below). Any page, the live
# one too, lists first what its tools/<page>-firmware.json names (each file checked against its
# sha256, every board offered; a file may name its own "release" and be a
# unit's SD "card"), then the same releases unless the list says
# "releases": false. With "link": true in the list, those files are checked the
# same way but not copied into the site: the catalog lists each at its own URL
# (a gist's raw files, one folder a release; its cards may be in another). A page whose commit has tools/<page>-catalog.json,
# {"catalog": URL}, gets that as its catalog and nothing else: its catalog and
# images live elsewhere (a gist, made with make-catalog.mjs --url).
set -euo pipefail

page=$1
mkdir -p "$2"
out=$(cd "$2" && pwd) fw=$(cd "$3" && pwd)
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

releases() {   # every release's images, newest first, after what OUT lists
  # A point re-release (2026.10.beta4.1) is listed under its release's name
  # (2026.10.beta4): the page does not tell the two files apart, and the newest
  # one of a name is the one listed. A release the page's own list has named
  # stays as it is there: that list has every board and the SD cards, and a
  # release's own files would take its place without them.
  # Newest first by version: GitHub lists by date, and a release made again
  # later (2026.12.beta2) came before a newer one.
  local listed=" " tag name card cards
  [ ! -f "$out/catalog.json" ] || listed=" $(jq -r '[.releases[].release] | join(" ")' "$out/catalog.json") "
  while read -r tag; do
    [ -n "$tag" ] && [ -d "$fw/$tag" ] || continue
    name=$(printf '%s' "$tag" | sed -E 's/^(.*\.beta[0-9]+)\.[0-9]+$/\1/')
    case "$listed" in *" $name "*) continue ;; esac
    listed="$listed$name "
    cards=()
    for card in "$fw/cards/$tag"/fpvos-ascent-vrxpro-*.img.xz; do
      [ ! -f "$card" ] || cards=(--card-url "https://github.com/gehee/fpvOS/releases/download/$tag/" --card "fpvos-vrx-pro=$card")
    done
    node tools/make-catalog.mjs --release "$name" --out "$out" ${cards[@]+"${cards[@]}"} "$fw/$tag"/*
  done < <(sed -E 's/^[0-9.]+$/&.z/' "$fw/tags" | sort -rV | sed 's/\.z$//')
}

if [ "$page" = live ]; then
  # tools/live-catalog.json: the live page's catalog as it is, in place of the
  # releases. Either the empty one, {"releases": []}: the page then says that no
  # release is published (a test catalog, a gist's id in the catalog box, still
  # installs); or a link, {"catalog": "https://..."}, as another page's
  # tools/<page>-catalog.json: a catalog and its images elsewhere (a gist's
  # catalog.json at one revision), followed once by the page and the app.
  # Delete the file to list every release again.
  if [ -f tools/live-catalog.json ]; then
    if jq -e 'has("catalog")' tools/live-catalog.json >/dev/null; then
      jq -e '.catalog | strings | test("^https://")' tools/live-catalog.json >/dev/null
      jq '{catalog}' tools/live-catalog.json > "$out/catalog.json"
      echo "live: the catalog at $(jq -r .catalog tools/live-catalog.json) (tools/live-catalog.json)"
      exit 0
    fi
    jq -e '.releases == []' tools/live-catalog.json >/dev/null
    jq -c '{releases}' tools/live-catalog.json > "$out/catalog.json"
    echo "live: no release published (tools/live-catalog.json)"
    exit 0
  fi
  # else tools/live-firmware.json's files, if it is there, and the releases
fi

if [ -f "tools/$page-catalog.json" ]; then
  jq -e '.catalog | strings | test("^https://")' "tools/$page-catalog.json" >/dev/null
  jq '{catalog}' "tools/$page-catalog.json" > "$out/catalog.json"
  cat "$out/catalog.json"
  exit 0
fi

with_releases=true
list="tools/$page-firmware.json"
if [ -f "$list" ]; then
  candidate=$(jq -r .release "$list")
  with_releases=$(jq -r 'if has("releases") then .releases else true end' "$list")
  link=$(jq -r '.link // false' "$list")
  jq -r '.files[] | "\(.url) \(.sha256) \(.name)"' "$list" |
    while read -r url sum name; do
      case "$name" in */*|.*|'') echo "bad file name: $name"; exit 1 ;; esac
      curl -sfL --retry 3 -o "$tmp/$name" "$url"
      echo "$sum  $tmp/$name" | sha256sum -c -
    done
  jq -r --arg top "$candidate" \
    'reduce (.files[] | .release // $top) as $r ([]; if index([$r]) then . else . + [$r] end) | .[]' "$list" |
    while read -r rel; do
      args=()
      if [ "$link" = true ]; then
        # the images' folder, then the cards'
        bases=$(jq -r --arg r "$rel" --arg top "$candidate" \
          '[.files[] | select((.release // $top) == $r)] | [map(select(.card | not)), map(select(.card))][] | [.[] | .url | sub("[^/]*$"; "")] | unique | if length == 1 then .[0] elif length == 0 then "-" else error("linked files of one release: more than one folder") end' "$list")
        { read -r base; read -r cards; } <<< "$bases"
        [ "$base" = - ] || args+=(--url "$base")
        [ "$cards" = - ] || args+=(--card-url "$cards")
      fi
      while read -r name card; do
        if [ "$card" = - ]; then args+=("$tmp/$name")
        else args+=(--card "$card=$tmp/$name"); fi
      done < <(jq -r --arg r "$rel" --arg top "$candidate" \
        '.files[] | select((.release // $top) == $r) | "\(.name) \(.card // "-")"' "$list")
      node tools/make-catalog.mjs --every-board --release "$rel" --out "$out" "${args[@]}"
    done
fi
if [ "$with_releases" != false ]; then releases; fi
