#!/usr/bin/env bash
# Seeded reader simulator gate (build 17, re-validation NO-GO).
#
# Run from native/ with the simulator .app as $1. Both CI jobs
# run this exact script — the push/PR build job and the
# TestFlight job (before archive/upload) — so a shipped build
# has passed the same gate as a PR build.
#
# Phases, all on the real iPhone Duo simulator, both displays:
#   1. fresh install -> empty-library shots
#   2. books://install loopback seed of the real sanguo
#      package (served from this repo on 127.0.0.1; the same
#      guarded install path as QR/catalog, no bundled data)
#      -> seeded reader shots; the pinyin layer must appear
#      in the HTTP log (ruby evidence chain)
#   3. terminate + relaunch + books://open/sanguo -> reopen
#      shots. This is what distinguishes a reader from a
#      consent sheet: a sheet differs from the library just
#      as a reader does, but installs nothing, so after
#      relaunch the open link lands on the library and
#      check-sim-shots.py fails the match.
#
# Simulator evidence only, never a device verdict (AGENTS
# #9/#23); no OCR proof of ruby glyphs.
set -euo pipefail

APP=${1:?usage: ci-seeded-reader.sh <path-to-simulator-.app>}
test -d "$APP"
ROOT=$(cd "$(dirname "$0")/.." && pwd)
BUNDLE=com.cixzhang.books
mkdir -p sim-shots

UDID=$(xcrun simctl list devices available | grep -F "iPhone Duo" \
  | grep -oE '[0-9A-F]{8}-[0-9A-F-]{27}' | tail -1)
if [ -z "$UDID" ]; then
  echo "::error::No iPhone Duo simulator for seeded reader shots"
  exit 1
fi
echo "iPhone Duo simulator $UDID, app $APP"

cleanup() {
  kill "$(cat /tmp/tb-http.pid 2>/dev/null)" 2>/dev/null || true
  xcrun simctl shutdown "$UDID" >/dev/null 2>&1 || true
}
trap cleanup EXIT

(cd "$ROOT" && python3 -m http.server 8123 \
  >/tmp/tb-http.log 2>&1 & echo $! > /tmp/tb-http.pid)
sleep 2
curl -sf http://127.0.0.1:8123/sanguo/meta.json | head -c 200
echo

shot() { # $1 = file stem; both Duo displays, gated (no || true)
  for D in 1 3; do
    xcrun simctl io "$UDID" screenshot --display=$D \
      "sim-shots/$1-display$D.png"
    test -s "sim-shots/$1-display$D.png"
  done
}
running() {
  # Capture, then grep the file: `launchctl list | grep -q`
  # under pipefail fails on launchctl's SIGPIPE (grep exits
  # on first match, writer gets signal 13) even when the app
  # IS running — run 51910292749, pid printed, gate failed.
  xcrun simctl spawn "$UDID" launchctl list \
    > /tmp/tb-launchctl.txt 2>/dev/null || true
  grep -q "$BUNDLE" /tmp/tb-launchctl.txt || {
      echo "::error::app not running ($1; crash?)"
      cat /tmp/tb-http.log
      exit 1
    }
}

xcrun simctl boot "$UDID" || true
xcrun simctl bootstatus "$UDID" -b
# Pre-approve the books:// scheme for CoreSimulatorBridge,
# the same schemeapproval plist Expo CLI writes before
# openurl. Without it iOS 27 shows an "Open in Threadbound
# Books?" system prompt that simctl cannot tap, and the seed
# link never reaches the app (runs 51700356709/51707109102:
# prompt screenshot, zero fetches). Must land before the
# first openurl; approving does not dismiss a shown prompt.
python3 - "$UDID" "$BUNDLE" <<'PY'
import os, plistlib, sys
udid, bundle = sys.argv[1], sys.argv[2]
path = os.path.expanduser(
    f"~/Library/Developer/CoreSimulator/Devices/{udid}"
    "/data/Library/Preferences/"
    "com.apple.launchservices.schemeapproval.plist")
data = {}
if os.path.exists(path):
    with open(path, "rb") as f:
        data = plistlib.load(f)
data["com.apple.CoreSimulator.CoreSimulatorBridge-->books"] = bundle
os.makedirs(os.path.dirname(path), exist_ok=True)
with open(path, "wb") as f:
    plistlib.dump(data, f)
print("schemeapproval:", path, data)
PY
# Fresh install: the loopback deep-link exemption covers a
# new slug only; an overwrite would (correctly) stop at the
# consent sheet and the reopen phase below would fail.
xcrun simctl uninstall "$UDID" "$BUNDLE" || true
xcrun simctl install "$UDID" "$APP"
xcrun simctl launch "$UDID" "$BUNDLE"
sleep 5
running "after fresh launch"
shot iPhone-Duo

SEED_URL="books://install?url=http%3A%2F%2F127.0.0.1%3A8123%2Fsanguo%2F&open=1"
xcrun simctl openurl "$UDID" "$SEED_URL"
# The Duo simulator on this runner is slow (install/launch
# took ~5 min, screenshots ~12 s each on run 51700356709, and
# a fixed sleep 20 saw zero fetches). Poll the HTTP log for
# the full fetch chain instead of sleeping a fixed interval;
# if nothing at all was fetched after 60 s, re-issue the
# deep link once (delivery can lag on a cold simulator).
# Screenshot before failing so the artifact shows the state
# the gate actually reached (prompt sheet vs library).
fetched_all() {
  for F in sanguo/passages.json sanguo/views/index.json \
      sanguo/views/pinyin-layer.json \
      sanguo/views/english-layer.json \
      sanguo/views/entity-index.json; do
    grep -q "$F" /tmp/tb-http.log || return 1
  done
}
for i in $(seq 1 48); do
  fetched_all && break
  if [ "$i" = 12 ] && \
     ! grep -q "sanguo/passages.json" /tmp/tb-http.log; then
    echo "no seed fetch after 60s; re-issuing deep link"
    xcrun simctl openurl "$UDID" "$SEED_URL" || true
  fi
  sleep 5
done
running "after seeded install"
# Relaunch + open before the seeded shot: the install
# notice banner ("Installed …", build 20 shell notices)
# overlays the reader and shifts content down, so a shot
# taken immediately after install cannot match the
# reopen shot (run 52011885341: same reader, diff 0.0955
# > 0.03, gate failed, no upload). Notice state does not
# persist across relaunch. Gate semantics unchanged: a
# consent sheet installs nothing, so this shot lands on
# the library and check-sim-shots.py fails the diff.
xcrun simctl terminate "$UDID" "$BUNDLE" || true
sleep 2
xcrun simctl launch "$UDID" "$BUNDLE"
sleep 15
xcrun simctl openurl "$UDID" "books://open/sanguo"
sleep 25
running "after seeded relaunch + books://open/sanguo"
shot sanguo-reader
for F in sanguo/meta.json sanguo/passages.json \
    sanguo/views/index.json sanguo/views/pinyin-layer.json \
    sanguo/views/english-layer.json \
    sanguo/views/entity-index.json; do
  grep -q "$F" /tmp/tb-http.log || {
    echo "::error::seeded install never fetched $F"
    cat /tmp/tb-http.log
    exit 1
  }
done

# Second phase: relaunch and open the installed book by slug.
# A consent sheet (nothing installed) cannot reproduce the
# reader here; check-sim-shots.py compares the phases.
xcrun simctl terminate "$UDID" "$BUNDLE" || true
sleep 2
xcrun simctl launch "$UDID" "$BUNDLE"
sleep 15
xcrun simctl openurl "$UDID" "books://open/sanguo"
sleep 25
running "after relaunch + books://open/sanguo"
shot sanguo-reopen

for STEM in iPhone-Duo sanguo-reader sanguo-reopen; do
  for D in 1 3; do
    sips -s format bmp "sim-shots/$STEM-display$D.png" \
      --out "sim-shots/$STEM-display$D.bmp" >/dev/null
  done
done
python3 "$ROOT/scripts/check-sim-shots.py" sim-shots
ls -la sim-shots
