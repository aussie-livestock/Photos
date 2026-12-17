# PhotosNext

A photo gallery for **iCloud Photos, OneDrive and Google Drive on Windows**: it combines the feel of Photos on a Mac with Microsoft's old Photo PhotosNext. PhotosNext reads the folders your cloud apps keep in sync, shows them as one timeline, and never changes your photos.

**Version 1.3.4**

### New in 1.3.4

- **Each Live Photo plays its own video.** The video is now linked through the photo's own iCloud item rather than its file name. Names repeat (iPhone numbers restart every 10,000 photos), and in one library 1,261 photos had picked up another photo's video this way.

### New in 1.3.3

- **Live Photos play from iCloud.** iCloud for Windows saves only the photo part of a Live Photo. PhotosNext now learns from iCloud which photos are Live Photos and streams the video part (a few MB) when you open one, or click it or the Live button. This needs iCloud sign-in under Sources & accounts.
- **The iCloud date list is complete again.** Live Photo videos were being counted towards iCloud's item total, which stopped the list early.
- **PhotosNext.exe stays the same between releases.** Windows Smart App Control judges a program file by its reputation, so a changed file can be blocked. Its version stamp (`EXE_VERSION` in `build.sh`) now only changes with Electron upgrades.

### New in 1.3.1–1.3.2

- **Live Photos are paired correctly.** iCloud's list now includes each Live Photo's video, which is stored with the photo rather than as an item of its own. Each video is matched to its photo by name and exact size and takes the photo's date. A photo and video then pair only if they were recorded within 3 seconds of each other.
  - Before, matching by name alone gave some Live Photos an unrelated video with the same number (iPhone numbers repeat every 10,000 photos). Those videos were also hidden from the library.
- **Videos must match iCloud by size, not just name,** to take an iCloud date. Dates already given wrongly are removed after the first full update of the list, and the file's own date is read instead.

### New in 1.3

- **Renamed to PhotosNext.** Your library data stays where it was (`%APPDATA%\Gallery`), so nothing is lost.
- **Lower memory use.**
  - Face recognition runs in a background worker that's closed a minute after scanning stops, which frees around 500 MB.
  - It isn't started at all when there are no new photos.
  - Face fingerprints are held at half precision, which halves their memory.
  - The Windows preview helpers close after 90 seconds idle.
  - The face-crop cache is capped.
- **Only changes are processed.**
  - The face scan's saved progress is now read in verified batches and retried if a read fails. Before, a failed read could make every photo look unscanned.
  - iCloud dates are fetched only for photos that don't have one yet, newest first, stopping at the first page with nothing new.
  - OneDrive dates are fetched only when needed.
  - Each file's own date is read once.
- **Live Photos play when opened,** and again when you click the photo.
- **Fixed:** "Open in default app" and "Show in folder" did nothing.

### New in 1.2

- **Ready for the Microsoft Store.** `build.sh` now also makes an MSIX package. Through the Store, Microsoft signs PhotosNext, so Windows SmartScreen doesn't warn and Smart App Control lets it run. See `msix/STORE-SUBMISSION.md`.
- **The face recognition model is downloaded by PhotosNext itself,** the first time it's needed and only after you click **Download face model**. The download resumes if the connection drops, and both files are checked against known SHA-256 hashes. The model is kept in PhotosNext's data folder, so the installer no longer runs a PowerShell script. Models installed by 1.0–1.1 are still used.

### New in 1.1.1

- The installer no longer assumes you use iCloud: it doesn't check for iCloud for Windows or offer to install it.
- The first screen asks you to **select your image folder(s)**: any mix of iCloud Photos, OneDrive, Google Drive or other folders.

### New in 1.1

- **Sorted by the date recorded.** Each photo and video is sorted by when it was taken. PhotosNext takes that date from iCloud or OneDrive (no download needed), then from the file itself (camera EXIF, or the recording date inside iPhone and other videos), then from the file name.
- **Several folders, one timeline.** You can add iCloud Photos, OneDrive, Google Drive and any other folders. A Sources list in the sidebar shows just one of them.
- **OneDrive sign-in and Google Drive support.** With OneDrive sign-in, PhotosNext streams videos that are only in the cloud and reads recorded dates without downloading, like iCloud. It uses read-only access through Microsoft's own browser sign-in. Google Drive needs no sign-in: PhotosNext reads the Google Drive for desktop folder, which streams files on demand, and takes dates from just the start of each file.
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
  - **OneDrive:** you sign in through Microsoft's own page in your browser, and PhotosNext gets read-only access to personal Microsoft accounts. With it, PhotosNext reads recorded dates and streams videos that are only in the cloud.
  - **Google Drive:** PhotosNext reads the Google Drive for desktop folder, which streams files on demand. It plays videos straight from there and reads dates from just the start of each file, so nothing is downloaded in full.
- **Face recognition, on your PC:**
  - Faces are detected with SCRFD and recognised with ArcFace (InsightFace `buffalo_l`), running on the graphics card through WebGPU, with the processor as a fallback.
  - PhotosNext groups faces into people, learns from your confirmations and corrections, and tags confident matches automatically.
  - Nothing is uploaded anywhere.

## Install

**From the Microsoft Store** (once published): the simplest route. Windows trusts it and keeps it updated.

**From GitHub:** download `PhotosNext-Setup-1.3.4.exe` from the **Releases** page and run it. No administrator rights are needed. The installer:

1. installs PhotosNext for the current user (`%LOCALAPPDATA%\Programs\PhotosNext App`);
2. adds a Desktop icon and a Start menu entry, plus an uninstaller under *Settings → Apps*.

The GitHub installer isn't code-signed:
- **SmartScreen** warns on first run. Choose **More info → Run anyway**.
- **Smart App Control,** if it is on, blocks the app outright. Use the Store version instead.

The first time PhotosNext looks for faces, it offers to download the InsightFace face recognition model (about 290 MB) from InsightFace's GitHub release.

PhotosNext keeps its own data in `%APPDATA%\Gallery`: people, face tags, albums, thumbnails, the face model and the iCloud session. The uninstaller asks whether to remove it.

### Requirements

- Windows 10 or 11, 64-bit.
- Your photos in one or more folders on this PC: for example [iCloud for Windows](https://apps.microsoft.com/detail/9pktq5699m62) with Photos turned on, OneDrive, Google Drive for desktop, or ordinary folders.
- For iCloud video streaming (optional): on your iPhone, turn **Access iCloud Data on the Web** on (Settings → your name → iCloud). Advanced Data Protection must be off.

## OneDrive sign-in setup

OneDrive sign-in uses a Microsoft Entra app registration whose ID goes in `app/oauth-config.json` (`microsoft.clientId`). The registration needs:
- *Personal Microsoft accounts only*;
- a *Public client/native* redirect of `http://localhost`;
- delegated Graph permissions `Files.Read`, `User.Read` and `offline_access`.

No client secret is used. The ID identifies the PhotosNext app only: each user signs in to their own account and gets access to their own OneDrive. If the ID is left blank, OneDrive shows as "Not set up" and everything else still works.

## Build

On Linux or WSL, with `curl`, `unzip`, Node 18+, NSIS 3 (`makensis`) and Python 3 with Pillow:

```sh
./build.sh
# → dist/PhotosNext-Setup-1.3.4.exe       GitHub installer
# → dist/PhotosNext-1.3.4.msix            Microsoft Store package (once msix/identity.env is filled in)
# → dist/PhotosNext-1.3.4-test.msix       the same package with a test identity, for local testing
```

**What the script does:**
1. Downloads Electron 45.6.1 for Windows and renames it to `PhotosNext.exe` with the PhotosNext icon.
2. Downloads ONNX Runtime Web 1.31.1 from npm.
3. Copies in `app/`.
4. Compiles `installer/gallery.nsi`.
5. Packs the MSIX with `tools/makemsix.py`. This is a small packer that follows Microsoft's open-source MSIX SDK, so no Windows SDK is needed. The Store signs the package on upload.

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
| `app/oauth-config.json` | PhotosNext's Microsoft app registration (client ID) used for OneDrive sign-in |
| `app/viddate.js` | Reads a video's recording date from its QuickTime / MP4 metadata |
| `app/heic*.js`, `app/exifr.umd.js` | Bundled third-party libraries (see `app/THIRD-PARTY-NOTICES.txt`); ONNX Runtime Web is fetched from npm by `build.sh` |
| `app/facemodel.js` | Downloads, unpacks and checks the face recognition model on first use |
| `installer/` | NSIS installer script and notice page |
| `msix/` | Store package manifest, identity, submission guide and listing text |
| `tools/icon.mjs` | Sets the icon and version details on `PhotosNext.exe` |
| `tools/makemsix.py`, `tools/assets.py` | Build the MSIX package and its tile images |
| `PRIVACY.md` | Privacy policy (linked from the Store listing) |

## Licences and caveats

- **InsightFace `buffalo_l` models are for non-commercial research use only.** They aren't included in this repository or in either package. PhotosNext downloads them from InsightFace's own release only after the user clicks **Download face model**, next to a note that they are for non-commercial use.
- **Cloud sign-ins are read-only.** PhotosNext never changes anything in iCloud or OneDrive.
- **iCloud streaming is unofficial.** It follows the approach of the open-source [pyicloud](https://github.com/timlaing/pyicloud) / [icloudpd](https://github.com/icloud-photos-downloader/icloud_photos_downloader) projects. Apple doesn't publish it for other apps, so it can break when Apple changes iCloud.com.
- **Third-party components:** Electron (MIT), ONNX Runtime Web (MIT), exifr (MIT), heic2any (MIT) and heic-to (LGPL-3.0). Their licences are in `app/THIRD-PARTY-NOTICES.txt`.
