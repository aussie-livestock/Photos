# Downloads the InsightFace buffalo_l model and keeps only the two files Gallery uses, checking each
# against its known SHA-256 so a damaged or altered download is never used.
param([string]$Dest)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$want = @{
  'det_10g.onnx'   = '5838f7fe053675b1c7a08b633df49e7af5495cee0493c7dcf6697200b85b5b91'
  'w600k_r50.onnx' = '4c06341c33c2ca1f86781dab0e829f88ad5b64be9fba56e56bc9ebdefc619e43'
}
function Good { foreach ($k in $want.Keys) { $f = Join-Path $Dest $k; if (!(Test-Path $f)) { return $false }; if ((Get-FileHash $f -Algorithm SHA256).Hash.ToLower() -ne $want[$k]) { return $false } }; return $true }
try {
  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  if (Good) { Write-Output 'The face recognition model is already installed.'; exit 0 }
  $zip = Join-Path $env:TEMP 'gallery-buffalo_l.zip'
  Write-Output 'Downloading the face recognition model (about 290 MB). This can take a few minutes...'
  Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_l.zip' -OutFile $zip
  Write-Output 'Unpacking...'
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $z = [IO.Compression.ZipFile]::OpenRead($zip)
  try { foreach ($e in $z.Entries) { if ($want.ContainsKey($e.Name)) { [IO.Compression.ZipFileExtensions]::ExtractToFile($e, (Join-Path $Dest $e.Name), $true) } } } finally { $z.Dispose() }
  Remove-Item $zip -Force -ErrorAction SilentlyContinue
  if (Good) { Write-Output 'Face recognition model installed.'; exit 0 }
  Write-Output 'The downloaded model did not match the expected files.'; exit 2
} catch { Write-Output ('Download failed: ' + $_.Exception.Message); exit 1 }
