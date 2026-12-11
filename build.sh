#!/usr/bin/env bash
# Builds dist/Gallery-Setup-1.0.0.exe from this repository (Linux or WSL).
# Needs: curl, unzip, node 18+, npm, makensis (NSIS 3).
set -euo pipefail
cd "$(dirname "$0")"
ELECTRON=45.6.1
rm -rf build dist && mkdir -p build/app dist
# 1. Windows Electron runtime, renamed to Gallery.exe
curl -fsSL -o build/electron.zip "https://github.com/electron/electron/releases/download/v${ELECTRON}/electron-v${ELECTRON}-win32-x64.zip"
unzip -q build/electron.zip -d build/app
mv build/app/electron.exe build/app/Gallery.exe
rm -f build/app/resources/default_app.asar
find build/app/locales -type f ! -name 'en-US.pak' ! -name 'en-GB.pak' -delete
# 2. Gallery itself (the face recognition model is NOT included; the installer downloads it)
mkdir -p build/app/resources/app
cp -r app/. build/app/resources/app/
# ONNX Runtime Web (the face engine) comes from npm rather than living in this repository
ORT=1.31.1
curl -fsSL -o build/ort.tgz "https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-${ORT}.tgz"
mkdir -p build/ort build/app/resources/app/ort && tar -xzf build/ort.tgz -C build/ort
for f in ort.webgpu.min.js ort-wasm-simd-threaded.asyncify.mjs ort-wasm-simd-threaded.asyncify.wasm; do cp "build/ort/package/dist/$f" build/app/resources/app/ort/; done
# 3. Icon and version details on Gallery.exe
if [ ! -d tools/node_modules ]; then (cd tools && npm init -y >/dev/null && npm i resedit@3 pe-library@2 >/dev/null); fi
node tools/icon.mjs build/app/Gallery.exe app/gallery.ico
# 4. Installer
(cd installer && makensis -V2 gallery.nsi)
sha256sum dist/*.exe
