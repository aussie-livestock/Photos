; PhotosNext installer: installs for the current user (no admin needed) and adds Desktop and Start
; menu shortcuts. PhotosNext downloads the face recognition model itself, the first time it's needed.
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define APP "PhotosNext"
!ifndef VER
  !define VER "1.3.4"
!endif
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\PhotosNext"

Name "${APP}"
OutFile "../dist/PhotosNext-Setup-${VER}.exe"
InstallDir "$LOCALAPPDATA\Programs\PhotosNext"
InstallDirRegKey HKCU "${UNKEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
BrandingText "${APP} ${VER}"
ShowInstDetails show

VIProductVersion "${VER}.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} installer"
VIAddVersionKey "FileVersion" "${VER}"
VIAddVersionKey "ProductVersion" "${VER}"
VIAddVersionKey "LegalCopyright" ""

!define MUI_ICON "../app/gallery.ico"
!define MUI_UNICON "../app/gallery.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "This will install ${APP} ${VER}, a photo gallery for your iCloud Photos, OneDrive and Google Drive on Windows.$\r$\n$\r$\nThe installer adds a ${APP} icon to your desktop.$\r$\n$\r$\nIf ${APP} is open, it will be closed.$\r$\n$\r$\nClick Next to continue."
!define MUI_LICENSEPAGE_TEXT_TOP "Please read this before installing."
!define MUI_LICENSEPAGE_BUTTON "I &agree"
!define MUI_COMPONENTSPAGE_SMALLDESC
!define MUI_FINISHPAGE_RUN "$INSTDIR\PhotosNext.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open ${APP} now"
!define MUI_FINISHPAGE_TEXT "${APP} is installed.$\r$\n$\r$\nWhen it opens, choose your image folder(s). PhotosNext suggests any iCloud Photos, OneDrive or Google Drive folders it finds on this PC, and you can add any other folder."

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
  ; PhotosNext is a single app window; close it so its files can be replaced.
  DetailPrint "Closing ${APP} if it's open..."
  nsExec::Exec 'taskkill /IM PhotosNext.exe /F'
  Pop $0
  ${If} $0 == "0"
    Sleep 1500
  ${EndIf}
FunctionEnd

Section "${APP}" SecApp
  SectionIn RO
  Call CloseGallery
  SetOutPath "$INSTDIR"
  ; The app itself (Electron runtime + PhotosNext). No user data: that lives in %APPDATA%\Gallery (its name from before the rename).
  File /r "../build/app/*"
  WriteUninstaller "$INSTDIR\Uninstall PhotosNext.exe"
  ; Start menu
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\PhotosNext.exe" "" "$INSTDIR\PhotosNext.exe" 0
  ; Add/Remove Programs entry for this user
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VER}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "${APP}"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\PhotosNext.exe"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall PhotosNext.exe"'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" "$0"
SectionEnd


Section "Desktop icon" SecDesktop
  CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\PhotosNext.exe" "" "$INSTDIR\PhotosNext.exe" 0
SectionEnd


!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecApp} "The ${APP} app."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "Puts a ${APP} icon on your desktop."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Function .onInit
  InitPluginsDir
FunctionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM PhotosNext.exe /F'
  Pop $0
  Sleep 1000
  Delete "$DESKTOP\${APP}.lnk"
  Delete "$SMPROGRAMS\${APP}.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNKEY}"
  MessageBox MB_YESNO|MB_ICONQUESTION "Also delete ${APP}'s saved data on this PC (people and face tags, favourites, albums, the face recognition model and the iCloud sign-in)?$\r$\n$\r$\nYour photos and iCloud are not affected either way." /SD IDNO IDNO +2
  RMDir /r "$APPDATA\Gallery" ; library data (kept under the app's old name)
SectionEnd
