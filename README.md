# Gallery

A photo gallery for **iCloud Photos on Windows**: it combines the feel of Photos on a Mac with Microsoft's old Photo Gallery. Gallery reads the folder that iCloud for Windows keeps in sync and never changes your photos.

**Version 1.0.0**

## Features

- **Timeline:** fast thumbnails for a large library (tested on about 68,000 items). You can browse by year, month or day, search by month, year or file name, and use Favourites, albums, Recently added, Live Photos, Screenshots and Videos.
- **HEIC support:** photos and Live Photos show in the viewer, along with EXIF details.
- **iCloud-only files download on demand,** with a progress bar and automatic retries when iCloud is slow or refuses.
- **Videos stream from iCloud (optional):**
  - Videos that are only in iCloud play straight from Apple's servers, from your own library and any iCloud Shared Photo Library.
  - This uses the same unofficial web sign-in that iCloud.com uses, with two-factor authentication.
  - Your password goes only to Apple and is never stored, and the session is encrypted with Windows' own protection.
  - It is read-only: it never changes anything in iCloud.
- **Face recognition, on your PC:**
  - Faces are detected with SCRFD and recognised with ArcFace (InsightFace `buffalo_l`), running on the graphics card through WebGPU, with the processor as a fallback.
  - Gallery groups faces into people, learns from your confirmations and corrections, and tags confident matches automatically.
  - Nothing is uploaded anywhere.

## Install

Download `Gallery-Setup-1.0.0.exe` from the **Releases** page and run it. No administrator rights are needed. The installer:

1. installs Gallery for the current user (`%LOCALAPPDATA%\Programs\Gallery App`);
2. downloads the InsightFace face recognition model (about 290 MB) from InsightFace's GitHub release, and checks both files against known SHA-256 hashes;
3. checks for iCloud for Windows and offers to open its Microsoft Store page if it's missing;
4. adds a Desktop icon and a Start menu entry, plus an uninstaller under *Settings → Apps*.

The installer isn't code-signed, so Windows SmartScreen will warn on first run: choose **More info → Run anyway**.

Gallery keeps its own data in `%APPDATA%\Gallery`: people, face tags, albums, thumbnails and the iCloud session. The uninstaller asks whether to remove it.

### Requirements

- Windows 10 or 11, 64-bit.
- [iCloud for Windows](https://apps.microsoft.com/detail/9pktq5699m62), signed in with Photos turned on.
- For video streaming: on your iPhone, turn **Access iCloud Data on the Web** on (Settings → your name → iCloud). Advanced Data Protection must be off.

## Build the installer

On Linux or WSL, with `curl`, `unzip`, Node 18+ and NSIS 3 (`makensis`):

```sh
./build.sh          # → dist/Gallery-Setup-1.0.0.exe
```

The script downloads Electron 45.6.1 for Windows (renamed to `Gallery.exe` with the Gallery icon) and ONNX Runtime Web 1.31.1 from npm. It then copies in `app/` and compiles `installer/gallery.nsi`.

## Repository layout

| Path | What it is |
|---|---|
| `app/main.js` | Electron main process: library scanning, Windows thumbnails, iCloud downloads, the `gal://` protocol |
| `app/preload.js` | The safe bridge between the window and the main process |
| `app/gallery.html` | The whole interface: timeline, viewer, people and face matching |
| `app/arcface.js` | Face detection and recognition with ONNX Runtime Web |
| `app/icloud.js` | iCloud web sign-in (SRP and two-factor), video listing and streaming |
| `app/heic*.js`, `app/exifr.umd.js` | Bundled third-party libraries (see `app/THIRD-PARTY-NOTICES.txt`); ONNX Runtime Web is fetched from npm by `build.sh` |
| `installer/` | NSIS installer script, notice page, model download and iCloud check scripts |
| `tools/icon.mjs` | Sets the icon and version details on `Gallery.exe` |

## Licences and caveats

- **InsightFace `buffalo_l` models are for non-commercial research use only.** They aren't included in this repository or in the installer. The installer downloads them from InsightFace's own release, and the user agrees to that licence on the installer's notice page.
- **iCloud streaming is unofficial.** It follows the approach of the open-source [pyicloud](https://github.com/timlaing/pyicloud) / [icloudpd](https://github.com/icloud-photos-downloader/icloud_photos_downloader) projects. Apple doesn't publish it for other apps, so it can break when Apple changes iCloud.com.
- **Third-party components:** Electron (MIT), ONNX Runtime Web (MIT), exifr (MIT), heic2any (MIT) and heic-to (LGPL-3.0). Their licences are in `app/THIRD-PARTY-NOTICES.txt`.
