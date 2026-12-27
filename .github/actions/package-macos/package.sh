#!/usr/bin/env bash
set -euo pipefail

[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
machine=$(uname -m)
case "$ARCH:$machine" in
  x64:x86_64) suffix=x64 ;;
  arm64:arm64) suffix=aarch64 ;;
  *) echo '::error::Expected a native Mac for the requested architecture.'; exit 1 ;;
esac
case "$FLAVOR" in
  standard) ;;
  offline) suffix="Offline.$suffix" ;;
  *) echo '::error::Unsupported macOS build flavor.'; exit 1 ;;
esac

out=$(mktemp -d "$RUNNER_TEMP/dsh-macos.XXXXXXXX")
mount="$out/mount"
dmg="$out/DSH.NSH_$VERSION.$suffix.dmg"
id=$(node -p 'require("./nsh.json").id')

verify_app() {
  local app=$1 plist="$1/Contents/Info.plist" exe
  codesign --verify --deep --strict --verbose=2 "$app"
  codesign --display --verbose=4 "$app" 2>&1 | grep -F 'Signature=adhoc'
  [[ $(plutil -extract CFBundleIdentifier raw "$plist") == "$id" ]]
  [[ $(plutil -extract CFBundleShortVersionString raw "$plist") == "$VERSION" ]]
  exe=$(plutil -extract CFBundleExecutable raw "$plist")
  [[ $(lipo -archs "$app/Contents/MacOS/$exe") == "$machine" ]]
  test -s "$app/Contents/Resources/AppIcon.icns"
  test -s "$app/Contents/Resources/nsh/bundle.nshc"
}

# Spotlight can briefly hold a new volume open on hosted macOS runners.
# Retry only those transient failures, not signing or verification errors.
disk_image() {
  local attempt
  for attempt in 1 2 3; do
    if hdiutil "$@" 2>&1 | tee "$out/hdiutil.log"; then return 0; fi
    grep -Eq 'Resource busy|DiskArbitration|drive not detached' "$out/hdiutil.log" || return 1
    if [[ "$attempt" == 3 ]]; then return 1; fi
    sleep "$((2 * attempt))"
  done
}

nsh package . --target macos --name 'DSH NSH' --app-version "$VERSION" \
  --icon "$PWD/assets/icon.png" --arch "$machine" --sign - --out "$out"
verify_app "$out/DSH NSH.app"
mkdir "$out/volume" "$mount"
mv "$out/DSH NSH.app" "$out/volume/"
ln -s /Applications "$out/volume/Applications"
disk_image create -ov -volname 'DSH NSH' -fs HFS+ -format UDZO -srcfolder "$out/volume" "$dmg"
hdiutil verify "$dmg"
disk_image attach -readonly -nobrowse -mountpoint "$mount" "$dmg"
trap 'disk_image detach "$mount"' EXIT
verify_app "$mount/DSH NSH.app"
[[ $(readlink "$mount/Applications") == /Applications ]]
disk_image detach "$mount"
trap - EXIT
mkdir -p dist/release
mv "$dmg" dist/release/
rm -rf "$out"
