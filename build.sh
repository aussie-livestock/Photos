#!/usr/bin/env bash
# Builds, from this repository (Linux or WSL):
#   dist/PhotosNext-Setup-<version>.exe     the installer for GitHub releases
#   dist/PhotosNext-<version>.msix          the Microsoft Store package (unsigned; the Store signs it)
#   dist/PhotosNext-<version>-test.msix     the same package with a test identity, for trying it out locally
# Needs: curl, unzip, node 18+, npm, makensis (NSIS 3), python3 with Pillow.
set -euo pipefail
cd "$(dirname "$0")"
ELECTRON=45.6.1
# Version stamped into PhotosNext.exe. Change it ONLY when upgrading Electron or changing the icon:
# a changed program file loses its standing with Windows Smart App Control, which can then block
# test builds (Store builds are signed by Microsoft and aren't affected). The app's own version is
# in app/package.json and can change freely.
EXE_VERSION=1.3.0
VER=$(node -p "require('./app/package.json').version")
rm -rf build dist && mkdir -p build/app dist
# 1. Windows Electron runtime, renamed to PhotosNext.exe
curl -fsSL -o build/electron.zip "https://github.com/electron/electron/releases/download/v${ELECTRON}/electron-v${ELECTRON}-win32-x64.zip"
unzip -q build/electron.zip -d build/app
mv build/app/electron.exe build/app/PhotosNext.exe
rm -f build/app/resources/default_app.asar
find build/app/locales -type f ! -name 'en-US.pak' ! -name 'en-GB.pak' -delete
# 2. PhotosNext itself (the face recognition model is NOT included; PhotosNext downloads it when first needed)
mkdir -p build/app/resources/app
cp -r app/. build/app/resources/app/
# ONNX Runtime Web (the face engine) comes from npm rather than living in this repository
ORT=1.31.1
curl -fsSL -o build/ort.tgz "https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-${ORT}.tgz"
mkdir -p build/ort build/app/resources/app/ort && tar -xzf build/ort.tgz -C build/ort
for f in ort.webgpu.min.js ort-wasm-simd-threaded.asyncify.mjs ort-wasm-simd-threaded.asyncify.wasm; do cp "build/ort/package/dist/$f" build/app/resources/app/ort/; done
# 3. Icon and version details on PhotosNext.exe
if [ ! -d tools/node_modules ]; then (cd tools && npm init -y >/dev/null && npm i resedit@3 pe-library@2 >/dev/null); fi
EXE_VERSION=$EXE_VERSION node tools/icon.mjs build/app/PhotosNext.exe app/gallery.ico
# 4. Installer
(cd installer && makensis -V2 -DVER="$VER" gallery.nsi)
# 5. Microsoft Store package
mkmsix() { # <identity env file> <out.msix>
  rm -rf build/msix && mkdir -p build/msix && cp -r build/app/. build/msix/
  python3 tools/assets.py app/gallery.ico build/msix/assets
  ( set -a; . "$1"; set +a
    sed -e "s|{{NAME}}|$MSIX_NAME|" -e "s|{{PUBLISHER}}|$MSIX_PUBLISHER|" -e "s|{{VERSION}}|$VER.0|" \
        -e "s|{{DISPLAY_NAME}}|$MSIX_DISPLAY_NAME|g" -e "s|{{PUBLISHER_DISPLAY_NAME}}|$MSIX_PUBLISHER_DISPLAY_NAME|" \
        msix/AppxManifest.template.xml > build/msix/AppxManifest.xml )
  python3 tools/makemsix.py build/msix "$2"
}
mkmsix msix/test-identity.env "dist/PhotosNext-$VER-test.msix"
if grep -q REPLACE msix/identity.env; then echo "Store package skipped: fill in msix/identity.env from Partner Center first."
else mkmsix msix/identity.env "dist/PhotosNext-$VER.msix"; fi
sha256sum dist/*
