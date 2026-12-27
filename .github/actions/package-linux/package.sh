#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
machine=$(uname -m)
case "$ARCH:$machine" in
  x64:x86_64)
    deb_arch=amd64
    image_arch=amd64
    elf_machine='Advanced Micro Devices X86-64'
    tool_sha=ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0
    runtime_sha=2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d
    ;;
  arm64:aarch64)
    deb_arch=arm64
    image_arch=aarch64
    elf_machine=AArch64
    tool_sha=f0837e7448a0c1e4e650a93bb3e85802546e60654ef287576f46c71c126a9158
    runtime_sha=00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444
    ;;
  *) echo '::error::Expected a native Linux runner for the requested architecture.'; exit 1 ;;
esac
case "$FLAVOR:$ARCH" in
  standard:*) deb_suffix=$deb_arch ;;
  offline:x64) deb_suffix=Offline ;;
  *) echo '::error::Unsupported Linux build flavor or architecture.'; exit 1 ;;
esac

out=$(mktemp -d "$RUNNER_TEMP/dsh-linux.XXXXXXXX")
trap 'rm -rf "$out"' EXIT
prefix="DSH.NSH_$VERSION"
id=$(node -p 'require("./nsh.json").id')
args=(--target linux --name 'DSH NSH' --app-version "$VERSION" --icon "$PWD/assets/icon.png" --out "$out")

verify_elf() {
  readelf -h "$1" | grep -E "Machine: +${elf_machine}$"
}

verify_payload() {
  local root=$1 app="$1/usr/lib/$id"
  test -x "$root/usr/bin/DSHNSH"
  test -s "$root/usr/share/applications/$id.desktop"
  test -s "$root/usr/share/icons/hicolor/256x256/apps/$id.png"
  test -s "$app/nsh/bundle.nshc"
  node -e 'const { id, version } = require(process.argv[1]);
    if (id !== process.argv[2] || version !== process.env.VERSION) throw Error("Wrong NSH app metadata")' \
    "$app/nsh/app.json" "$id"
  verify_elf "$app/DSHNSH"
  ldd "$app/DSHNSH" > "$out/ldd.txt"
  if grep 'not found' "$out/ldd.txt"; then exit 1; fi
}

nsh package . "${args[@]}" --format deb
# NSH 0.11 declares GTK and WebKit only. Preserve its files and add the native
# audio dependencies (including Ubuntu 24.04's ALSA package name).
deb="$out/$prefix.$deb_suffix.deb"
dpkg-deb --raw-extract "$out/dsh-nsh_${VERSION}_${deb_arch}.deb" "$out/debian"
sed -i '/^Depends:/s/$/, libasound2t64 | libasound2, gstreamer1.0-plugins-base, gstreamer1.0-plugins-good/' \
  "$out/debian/DEBIAN/control"
dpkg-deb --root-owner-group -Zgzip -z4 --build "$out/debian" "$deb"
dpkg-deb --info "$deb"
[[ $(dpkg-deb -f "$deb" Architecture) == "$deb_arch" ]]
[[ $(dpkg-deb -f "$deb" Version) == "$VERSION" ]]
dpkg-deb -f "$deb" Depends | grep -F libasound2
apt-get --simulate install "$deb"
dpkg-deb --extract "$deb" "$out/check-deb"
verify_payload "$out/check-deb"

if [[ "$FLAVOR" == standard ]]; then
  # Pin both components: appimagetool otherwise fetches a moving runtime.
  sudo apt-get -o Acquire::Retries=3 install -y --no-install-recommends desktop-file-utils
  base=https://github.com/AppImage
  curl -fsSL --retry 3 "$base/appimagetool/releases/download/1.9.1/appimagetool-$machine.AppImage" -o "$out/tool"
  curl -fsSL --retry 3 "$base/type2-runtime/releases/download/20251108/runtime-$machine" -o "$out/runtime"
  (cd "$out" && printf '%s  tool\n%s  runtime\n' "$tool_sha" "$runtime_sha" | sha256sum -c -)
  export NSH_APPIMAGETOOL="$out/appimagetool"
  cat > "$NSH_APPIMAGETOOL" <<'EOF'
#!/bin/sh
exec "${0%/*}/tool" --runtime-file "${0%/*}/runtime" "$@"
EOF
  chmod +x "$out/tool" "$NSH_APPIMAGETOOL"
  # NSH sets ARCH and APPIMAGE_EXTRACT_AND_RUN, so no FUSE mount is needed.
  nsh package . "${args[@]}" --format appimage
  image="$out/DSH NSH-$machine.AppImage"
  verify_elf "$image"
  (cd "$out" && "$image" --appimage-extract > /dev/null)
  test -x "$out/squashfs-root/AppRun"
  test -s "$out/squashfs-root/.DirIcon"
  verify_payload "$out/squashfs-root"
  install -Dm755 "$image" "dist/release/$prefix.$image_arch.AppImage"
fi
install -Dm644 "$deb" "dist/release/$prefix.$deb_suffix.deb"
