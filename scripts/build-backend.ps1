param([string]$Python = '.\.venv\Scripts\python.exe')
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $taskRoot
& $Python -m pip check
if ($LASTEXITCODE -ne 0) {throw 'Resolve Python dependency conflicts before packaging.'}
& $Python scripts\collect-licenses.py
if ($LASTEXITCODE -ne 0) {throw 'License collection failed.'}
$env:TRANSCRIBER_FFMPEG_DIR=Join-Path $taskRoot 'resources\ffmpeg'
$env:PYTHONPATH=(Join-Path $taskRoot 'scripts\pyinstaller-hooks')+[IO.Path]::PathSeparator+$taskRoot
$env:PATH=$env:TRANSCRIBER_FFMPEG_DIR+[IO.Path]::PathSeparator+$env:PATH
$ErrorActionPreference='Continue' # Windows PowerShell treats redirected native stderr as error records.
& $Python -m PyInstaller --noconfirm --clean --distpath build\backend-dist --workpath build\backend-work backend\transcriber-backend.spec
$taskPackagingExit=$LASTEXITCODE
$ErrorActionPreference='Stop'
if ($taskPackagingExit -ne 0) {throw 'Backend packaging failed.'}
$taskSource = Join-Path $taskRoot 'build\backend-dist\transcriber-backend'
$taskDestination = Join-Path $taskRoot 'resources\backend'
if (!(Test-Path -LiteralPath (Join-Path $taskSource 'transcriber-backend.exe'))) {throw 'Bundled executable is missing.'}
# Replace the bundle so removed modules and dependency files cannot survive a rebuild.
$taskDestination = [IO.Path]::GetFullPath($taskDestination)
if ($taskDestination -ne (Join-Path $taskRoot 'resources\backend') -or !$taskDestination.StartsWith($taskRoot+[IO.Path]::DirectorySeparatorChar)) {throw 'Unsafe backend destination.'}
if (Test-Path -LiteralPath $taskDestination) {
    if ((Get-Item -LiteralPath $taskDestination).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Backend destination must not be a link.'}
    Remove-Item -LiteralPath $taskDestination -Recurse -Force
}
New-Item -ItemType Directory -Path $taskDestination -Force | Out-Null
Copy-Item -Path (Join-Path $taskSource '*') -Destination $taskDestination -Recurse -Force
Write-Output 'Python backend is ready in resources/backend.'
