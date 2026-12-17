# Publishing PhotosNext to the Microsoft Store

Store apps are signed by Microsoft. That means no SmartScreen warning, and Smart App Control lets PhotosNext run.

## 1. Create a developer account (free, once)

1. Go to https://developer.microsoft.com/store/register and choose **Get started for free**, then **Individual developer**.
2. Sign in with your personal Microsoft account and complete the identity check.
   - The country you choose can't be changed later.
   - Partner Center can take up to 30 minutes to show you as verified.

## 2. Reserve the name

In Partner Center, go to **Apps and games → New product → MSIX or PWA app** and reserve a name.
- "PhotosNext" on its own is probably taken. Try something like **PhotosNext for Photos** or **Faas PhotosNext**.
- Don't use "iCloud", "OneDrive" or "Google" in the name itself. Those are other companies' trademarks, and Store policy forbids names that suggest an affiliation. You can mention them in the description.

## 3. Copy the identity into `msix/identity.env`

Open your app → **Product management → Product identity**. Copy these three values exactly:

| Partner Center field | goes in |
|---|---|
| Package/Identity/Name | `MSIX_NAME` |
| Package/Identity/Publisher | `MSIX_PUBLISHER` |
| Package/Properties/PublisherDisplayName | `MSIX_PUBLISHER_DISPLAY_NAME` |

Also set `MSIX_DISPLAY_NAME` to the name you reserved.

Then run `./build.sh`. This produces `dist/PhotosNext-<version>.msix`.

## 4. Fill in the submission

**Pricing and availability**
- Markets: all, or just Australia to start.
- Visibility: **Private audience** for a first test, so only email addresses you list can install it. Switch to **Public** in a later submission.
- Price: free.

**Properties**
- Category: **Photo & video**.
- Privacy policy URL: https://github.com/aussie-livestock/Photos/blob/main/PRIVACY.md (the repository must be public).
- Product declarations: tick nothing special. PhotosNext doesn't need Xbox, pen or similar features.

**Age ratings**
- Complete the questionnaire. Answer *no* to user-generated content shared between users, location sharing, purchases and the rest.
- It should come out as 3+ / Everyone.

**Packages**
- Upload `PhotosNext-<version>.msix`. Partner Center checks it on upload; any error there is specific, so send it to me.
- Device families: Windows 10/11 Desktop only.

**Store listing (English (United States))**
- Description, features and keywords: use the text below.
- Screenshots: at least one at 1366×768 or larger. Take them of PhotosNext on your PC with photos you're happy to show publicly.
- Logos: optional. The Store uses the package's logo if you leave them out.

**Submission options**

PhotosNext needs the restricted capability `runFullTrust`. When Partner Center asks why, paste this:

> PhotosNext is a desktop (Win32/Electron) app packaged as MSIX. runFullTrust is required for every packaged desktop app: PhotosNext reads photo folders the user chooses, uses Windows' thumbnail cache through PowerShell for fast previews, and runs a local sign-in listener for OneDrive (OAuth loopback redirect).

**Notes for certification**

> No account is needed to test PhotosNext. On first start, click "Select your image folder(s)" and choose any folder with photos (for example Pictures). Face recognition asks before downloading its model (about 290 MB, from InsightFace's GitHub release). iCloud and OneDrive sign-in are optional extras and are not needed to use the app.

## Listing text

**Short description** (shown at the top)

Browse iCloud Photos, OneDrive and Google Drive photo folders on Windows in one fast timeline, with people found by on-device face recognition.

**Description**

PhotosNext brings your whole photo library together on Windows. It reads the folders your iCloud for Windows, OneDrive and Google Drive apps keep in sync, plus any other folder, and shows them as one timeline sorted by the date each photo and video was taken.

- Fast thumbnails, even for libraries of tens of thousands of photos
- Browse by year, month or day; search by month, year or file name
- Favourites, albums, Live Photos, Screenshots and Videos
- HEIC support and camera details for each photo
- People: faces are found and grouped on your PC, and PhotosNext learns from your corrections. No photo leaves your PC.
- Optional iCloud sign-in streams videos that are only in iCloud, including a Shared Photo Library
- Optional OneDrive sign-in streams cloud-only videos and reads dates without downloading
- Read-only: PhotosNext never changes or deletes your photos

PhotosNext is free, has no ads and collects no data.

**Features** (one per line)
- One timeline for iCloud Photos, OneDrive, Google Drive and other folders
- Sorted by the date each photo or video was recorded
- On-device face recognition to find and name people
- Streams iCloud-only and OneDrive-only videos
- HEIC and Live Photos support
- Albums, favourites and fast search
- No ads, no tracking, read-only access to your photos

**Search terms**
- photos
- gallery
- iCloud
- HEIC
- face recognition

## Updates

1. Raise the version in `app/package.json`.
2. Run `./build.sh`.
3. In Partner Center, create a new submission, replace the package, and submit it.

Installed copies update automatically from the Store.

## Trying the package before submitting

`dist/PhotosNext-<version>-test.msix` has a test identity so you can install it on your own PC without the Store.

1. Open PowerShell **as administrator** (needed for unsigned packages that contain programs) and run:

   ```
   Add-AppxPackage -Path "$env:USERPROFILE\Downloads\PhotosNext-1.2.0-test.msix" -AllowUnsigned
   ```

   This needs Windows 11; Windows 10 can't install unsigned packages.
   If it fails, the red error text says exactly what Windows objected to; send it to me.
2. "PhotosNext (test)" appears in the Start menu.
3. Smart App Control still blocks it, because only the Store copy is signed. Test it with Smart App Control off.
4. To remove it:

   ```
   Get-AppxPackage PhotosNext.Test | Remove-AppxPackage
   ```
