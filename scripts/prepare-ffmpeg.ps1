param(
  [Parameter(Mandatory=$true)][string]$ArchiveDirectory,
  [Parameter(Mandatory=$true)][string]$BuildUrl,
  [Parameter(Mandatory=$true)][string]$SourceUrl
)
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$taskInput = (Resolve-Path -LiteralPath $ArchiveDirectory).Path
$taskBin = Join-Path $taskInput 'bin'
if (!(Test-Path -LiteralPath (Join-Path $taskBin 'ffmpeg.exe')) -or !(Test-Path -LiteralPath (Join-Path $taskBin 'ffprobe.exe'))) { throw 'Archive must include bin/ffmpeg.exe and bin/ffprobe.exe.' }
$taskTarget = Join-Path $taskRoot 'resources\ffmpeg'
New-Item -ItemType Directory -Path $taskTarget -Force | Out-Null
Copy-Item -Path (Join-Path $taskBin '*') -Destination $taskTarget -Force
$taskLicenses = Join-Path $taskRoot 'resources\licenses\ffmpeg'
New-Item -ItemType Directory -Path $taskLicenses -Force | Out-Null
foreach ($taskDirectory in @('doc','licenses')) {
  $taskSource = Join-Path $taskInput $taskDirectory
  if (Test-Path -LiteralPath $taskSource) {Copy-Item -LiteralPath $taskSource -Destination $taskLicenses -Recurse -Force}
}
Get-ChildItem -LiteralPath $taskInput -File | Where-Object Name -Match 'LICENSE|COPYING|README' | Copy-Item -Destination $taskLicenses -Force
$taskVersion = (& (Join-Path $taskTarget 'ffmpeg.exe') -version) -join "`n"
$taskNotice = @"
FFmpeg is distributed as replaceable shared libraries and standalone executables.
Build download: $BuildUrl
Corresponding source/build provenance: $SourceUrl
Distributor license texts are in licenses/ffmpeg.

$taskVersion
"@
[IO.File]::WriteAllText((Join-Path $taskRoot 'resources\licenses\FFmpeg-NOTICE.txt'),$taskNotice)
