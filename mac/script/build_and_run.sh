#!/bin/bash
set -euo pipefail
cd -P -- "$(dirname -- "$0")/.."
export TMPDIR="$PWD/.build/tmp"
export CLANG_MODULE_CACHE_PATH="$PWD/.build/clang"
export SWIFT_MODULECACHE_PATH="$PWD/.build/modules"
mkdir -p "$TMPDIR" .build/Flux.iconset Flux.app/Contents/{MacOS,Resources}
target="$(uname -m)-apple-macosx13.0"
xcrun swiftc -swift-version 5 -target "$target" -module-cache-path "$SWIFT_MODULECACHE_PATH" icon.swift -o .build/make-icon
.build/make-icon .build/Flux.iconset
/usr/bin/iconutil -c icns .build/Flux.iconset -o Flux.app/Contents/Resources/Flux.icns
/usr/bin/plutil -lint Info.plist
cp Info.plist Flux.app/Contents/Info.plist
xcrun swiftc -swift-version 5 -target "$target" -module-cache-path "$SWIFT_MODULECACHE_PATH" -O main.swift -o .build/Flux
cp .build/Flux Flux.app/Contents/MacOS/Flux
# Only a self-test may run as a bare executable. App launches are Finder-style.
Flux.app/Contents/MacOS/Flux --self-check
case "${1:-run}" in
  --verify|verify|--build-only) exit 0 ;;
  run) test -f Flux/Workspace/launch.py || { echo 'Place Flux.app beside the complete Flux folder to open it.'; exit 1; }
       /usr/bin/open "$PWD/Flux.app" ;;
  *) echo 'Usage: ./script/build_and_run.sh [--verify]'; exit 2 ;;
esac
