# Gallery

A photo gallery for **iCloud Photos, OneDrive and Google Drive on Windows**: it combines the feel of Photos on a Mac with Microsoft's old Photo Gallery. Gallery reads the folders your cloud apps keep in sync, shows them as one timeline, and never changes your photos.

**Version 1.1.1**

### New in 1.1.1

- The installer no longer assumes you use iCloud: it doesn't check for iCloud for Windows or offer to install it.
- The first screen asks you to **select your image folder(s)**: any mix of iCloud Photos, OneDrive, Google Drive or other folders.

### New in 1.1

- **Sorted by the date recorded.** Each photo and video is sorted by when it was taken. Gallery takes that date from iCloud or OneDrive (no download needed), then from the file itself (camera EXIF, or the recording date inside iPhone and other videos), then from the file name.
- **Several folders, one timeline.** You can add iCloud Photos, OneDrive, Google Drive and any other folders. A Sources list in the sidebar shows just one of them.
- **OneDrive sign-in and Google Drive support.** With OneDrive sign-in, Gallery streams videos that are only in the cloud and reads recorded dates without downloading, like iCloud. It uses read-only access through Microsoft's own browser sign-in. Google Drive needs no sign-in: Gallery reads the Google Drive for desktop folder, which streams files on demand, and takes dates from just the start of each file.
- **Less iCloud traffic.** Thumbnails no longer make iCloud download full photos just to read their camera date.

## Features

- **Timeline:** fast thumbnails for a large library (tested on about 68,000 items). You can browse by year, month or day, search by month, year or file name, and use Favourites, albums, Recently added, Live Photos, Screenshots and Videos.
- **HEIC support:** photos and Live Photos show in the viewer, along with EXIF details.
- **iCloud-only files download on demand,** with a progress bar and automatic retries when iCloud is slow or refuses.
- **Videos stream from iCloud (optional):**
  - Videos that are only in iCloud play straight from Apple's servers, from your own library and any iCloud Shared Photo Library.
  - This uses the same unofficial web sign-in that iCloud.com uses, with two-factor authentication.
  - Your password goes only to Apple and is never stored, and the session is encrypted with Windows' own protection.
  - It is read-only: it never changes anything in iCloud.
- **OneDrive (optional sign-in) and Google Drive (no sign-in):**
  - **OneDrive:** you sign in through Microsoft's own page in your browser, and Gallery gets read-only access to personal Microsoft accounts. With it, Gallery reads recorded dates and streams videos that are only in the cloud.
  - **Google Drive:** Gallery reads the Google Drive for desktop folder, which streams files on demand. It plays videos straight from there and reads dates from just the start of each file, so nothing is downloaded in full.
- **Face recognition, on your PC:**
  - Faces are detected with SCRFD and recognised with ArcFace (InsightFace `buffalo_l`), running on the graphics card through WebGPU, with the processor as a fallback.
  - Gallery groups faces into people, learns from your confirmations and corrections, and tags confident matches automatically.
  - Nothing is uploaded anywhere.

## Install

Download `Gallery-Setup-1.1.1.exe` from the **Releases** page and run it. No administrator rights are needed. The installer:

1. installs Gallery for the current user (`%LOCALAPPDATA%\Programs\Gallery App`);
2. downloads the InsightFace face recognition model (about 290 MB) from InsightFace's GitHub release, and checks both files against known SHA-256 hashes;
3. adds a Desktop icon and a Start menu entry, plus an uninstaller under *Settings → Apps*.

The installer isn't code-signed, so Windows SmartScreen will warn on first run: choose **More info → Run anyway**.

Gallery keeps its own data in `%APPDATA%\Gallery`: people, face tags, albums, thumbnails and the iCloud session. The uninstaller asks whether to remove it.

### Requirements

- Windows 10 or 11, 64-bit.
- Your photos in one or more folders on this PC: for example [iCloud for Windows](https://apps.microsoft.com/detail/9pktq5699m62) with Photos turned on, OneDrive, Google Drive for desktop, or ordinary folders.
- For iCloud video streaming (optional): on your iPhone, turn **Access iCloud Data on the Web** on (Settings → your name → iCloud). Advanced Data Protection must be off.

## OneDrive sign-in setup

OneDrive sign-in uses a Microsoft Entra app registration whose ID goes in `app/oauth-config.json` (`microsoft.clientId`). The registration needs:
- *Personal Microsoft accounts only*;
- a *Public client/native* redirect of `http://localhost`;
- delegated Graph permissions `Files.Read`, `User.Read` and `offline_access`.

No client secret is used. The ID identifies the Gallery app only: each user signs in to their own account and gets access to their own OneDrive. If the ID is left blank, OneDrive shows as "Not set up" and everything else still works.

## Build the installer

On Linux or WSL, with `curl`, `unzip`, Node 18+ and NSIS 3 (`makensis`):

```sh
./build.sh          # → dist/Gallery-Setup-1.1.1.exe
```

The script downloads Electron 45.6.1 for Windows (renamed to `Gallery.exe` with the Gallery icon) and ONNX Runtime Web 1.31.1 from npm. It then copies in `app/` and compiles `installer/gallery.nsi`.

## Repository layout

| Path | What it is |
|---|---|
| `app/main.js` | Electron main process: library scanning, Windows thumbnails, iCloud downloads, the `gal://` protocol |
| `app/preload.js` | The safe bridge between the window and the main process |
| `app/gallery.html` | The whole interface: timeline, viewer, people and face matching |
| `app/arcface.js` | Face detection and recognition with ONNX Runtime Web |
| `app/icloud.js` | iCloud web sign-in (SRP and two-factor), video and recorded-date listing, streaming |
| `app/oauth.js` | Browser sign-in (OAuth with PKCE and a loopback redirect) for OneDrive |
| `app/clouds.js` | OneDrive (Microsoft Graph): recorded dates and streaming |
| `app/oauth-config.json` | Gallery's Microsoft app registration (client ID) used for OneDrive sign-in |
| `app/viddate.js` | Reads a video's recording date from its QuickTime / MP4 metadata |
| `app/heic*.js`, `app/exifr.umd.js` | Bundled third-party libraries (see `app/THIRD-PARTY-NOTICES.txt`); ONNX Runtime Web is fetched from npm by `build.sh` |
| `installer/` | NSIS installer script, notice page and model download script |
| `tools/icon.mjs` | Sets the icon and version details on `Gallery.exe` |

## Licences and caveats

- **InsightFace `buffalo_l` models are for non-commercial research use only.** They aren't included in this repository or in the installer. The installer downloads them from InsightFace's own release, and the user agrees to that licence on the installer's notice page.
- **Cloud sign-ins are read-only.** Gallery never changes anything in iCloud or OneDrive.
- **iCloud streaming is unofficial.** It follows the approach of the open-source [pyicloud](https://github.com/timlaing/pyicloud) / [icloudpd](https://github.com/icloud-photos-downloader/icloud_photos_downloader) projects. Apple doesn't publish it for other apps, so it can break when Apple changes iCloud.com.
- **Third-party components:** Electron (MIT), ONNX Runtime Web (MIT), exifr (MIT), heic2any (MIT) and heic-to (LGPL-3.0). Their licences are in `app/THIRD-PARTY-NOTICES.txt`.
