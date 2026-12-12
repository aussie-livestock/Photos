; Gallery installer: installs for the current user (no admin needed), downloads the face
; recognition model, checks for iCloud for Windows, and adds Desktop and Start menu shortcuts.
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define APP "Gallery"
!define VER "1.1.0"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Gallery"

Name "${APP}"
OutFile "../dist/Gallery-Setup-${VER}.exe"
InstallDir "$LOCALAPPDATA\Programs\Gallery App"
InstallDirRegKey HKCU "${UNKEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
BrandingText "${APP} ${VER}"
ShowInstDetails show

VIProductVersion "1.1.0.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} installer"
VIAddVersionKey "FileVersion" "${VER}"
VIAddVersionKey "ProductVersion" "${VER}"
VIAddVersionKey "LegalCopyright" ""

!define MUI_ICON "../app/gallery.ico"
!define MUI_UNICON "../app/gallery.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "This will install ${APP} ${VER}, a photo gallery for your iCloud Photos, OneDrive and Google Drive on Windows.$\r$\n$\r$\nThe installer also downloads the face recognition model, checks that iCloud for Windows is set up, and adds a ${APP} icon to your desktop.$\r$\n$\r$\nIf ${APP} is open, it will be closed.$\r$\n$\r$\nClick Next to continue."
!define MUI_LICENSEPAGE_TEXT_TOP "Please read this before installing."
!define MUI_LICENSEPAGE_BUTTON "I &agree"
!define MUI_COMPONENTSPAGE_SMALLDESC
!define MUI_FINISHPAGE_RUN "$INSTDIR\Gallery.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open ${APP} now"
!define MUI_FINISHPAGE_TEXT "${APP} is installed.$\r$\n$\r$\nWhen it opens, it finds your photo folders (iCloud Photos, OneDrive, Google Drive) and shows Sources & accounts, where you can add folders and sign in to stream videos (optional)."

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "notice.txt"
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function CloseGallery
  ; Gallery is a single app window; close it so its files can be replaced.
  DetailPrint "Closing ${APP} if it's open..."
  nsExec::Exec 'taskkill /IM Gallery.exe /F'
  Pop $0
  ${If} $0 == "0"
    Sleep 1500
  ${EndIf}
FunctionEnd

Section "${APP}" SecApp
  SectionIn RO
  Call CloseGallery
  SetOutPath "$INSTDIR"
  ; The app itself (Electron runtime + Gallery). No user data: that lives in %APPDATA%\Gallery.
  File /r "../build/app/*"
  WriteUninstaller "$INSTDIR\Uninstall Gallery.exe"
  ; Start menu
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\Gallery.exe" "" "$INSTDIR\Gallery.exe" 0
  ; Add/Remove Programs entry for this user
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VER}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "${APP}"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\Gallery.exe"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall Gallery.exe"'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" "$0"
SectionEnd

Section "Download face recognition model (about 290 MB)" SecModel
  SetOutPath "$PLUGINSDIR"
  File "getmodel.ps1"
  retry:
  DetailPrint "Getting the face recognition model..."
  nsExec::ExecToLog 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\getmodel.ps1" -Dest "$INSTDIR\resources\app\models\arcface"'
  Pop $0
  ${If} $0 != "0"
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "The face recognition model couldn't be downloaded. Check your internet connection and click Retry.$\r$\n$\r$\nClick Cancel to skip it: ${APP} still works, but face recognition stays off until you run this installer again." IDRETRY retry
    DetailPrint "Skipped the face recognition model."
  ${EndIf}
SectionEnd

Section "Desktop icon" SecDesktop
  CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\Gallery.exe" "" "$INSTDIR\Gallery.exe" 0
SectionEnd

Section "-iCloud check"
  SetOutPath "$PLUGINSDIR"
  File "icloudcheck.ps1"
  DetailPrint "Checking for iCloud for Windows..."
  nsExec::Exec 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\icloudcheck.ps1"'
  Pop $0
  ${If} $0 == "0"
    DetailPrint "iCloud for Windows is set up."
  ${Else}
    MessageBox MB_YESNO|MB_ICONINFORMATION "${APP} shows the photos that iCloud for Windows keeps on this PC, and iCloud for Windows doesn't seem to be set up yet.$\r$\n$\r$\nOpen the Microsoft Store to install it now? After installing, sign in with your Apple Account and turn on Photos." IDNO +2
    ExecShell "open" "ms-windows-store://pdp/?productid=9PKTQ5699M62"
  ${EndIf}
  SetOutPath "$INSTDIR"
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecApp} "The ${APP} app."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecModel} "Downloads InsightFace's face recognition model from GitHub (non-commercial use only). Needed to find and group people."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "Puts a ${APP} icon on your desktop."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Function .onInit
  InitPluginsDir
FunctionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM Gallery.exe /F'
  Pop $0
  Sleep 1000
  Delete "$DESKTOP\${APP}.lnk"
  Delete "$SMPROGRAMS\${APP}.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNKEY}"
  MessageBox MB_YESNO|MB_ICONQUESTION "Also delete ${APP}'s saved data on this PC (people and face tags, favourites, albums and the iCloud sign-in)?$\r$\n$\r$\nYour photos and iCloud are not affected either way." /SD IDNO IDNO +2
  RMDir /r "$APPDATA\Gallery"
SectionEnd
