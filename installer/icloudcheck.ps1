# Exit 0 if iCloud for Windows looks installed (the app, or an iCloud Photos folder), 1 if not.
$h = $env:USERPROFILE
$dirs = @("$h\iCloudPhotos\iCloud Photos\Photos", "$h\iCloudPhotos\Photos", "$h\Pictures\iCloud Photos\Photos")
foreach ($d in $dirs) { if (Test-Path $d) { exit 0 } }
try { if (Get-AppxPackage -Name 'AppleInc.iCloud' -ErrorAction Stop) { exit 0 } } catch { }
exit 1
