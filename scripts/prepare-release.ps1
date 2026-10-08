# Join locally downloaded release parts and verify every byte before running Setup.
$ErrorActionPreference = 'Stop'
$taskReleaseFolder = [IO.Path]::GetFullPath($PSScriptRoot)
$taskManifest = Get-Content -LiteralPath (Join-Path $taskReleaseFolder 'payload-manifest.json') -Raw | ConvertFrom-Json
if ($taskManifest.version -notmatch '^\d+\.\d+\.\d+$' -or $taskManifest.payload -ne "workfolio-$($taskManifest.version)-x64.nsis.7z" -or $taskManifest.sha256 -notmatch '^[a-f0-9]{64}$') { throw 'Invalid release manifest.' }
if ($taskManifest.parts.Count -lt 1 -or $taskManifest.parts.Count -gt 20) { throw 'Invalid release part count.' }
$taskPayload = Join-Path $taskReleaseFolder $taskManifest.payload
$taskTemporary = $taskPayload + '.joining'
$taskInstaller = Join-Path $taskReleaseFolder "Workfolio-$($taskManifest.version)-Setup.exe"
if (!(Test-Path -LiteralPath $taskInstaller -PathType Leaf)) { throw 'Download the matching Setup.exe into this folder.' }
$taskExpectedIndex = 1
foreach ($taskPart in $taskManifest.parts) {
    $taskExpectedName = $taskManifest.payload + '.' + $taskExpectedIndex.ToString('000')
    if ($taskPart.name -ne $taskExpectedName -or $taskPart.sha256 -notmatch '^[a-f0-9]{64}$') { throw 'Invalid release part name or checksum.' }
    $taskPartPath = Join-Path $taskReleaseFolder $taskPart.name
    if (!(Test-Path -LiteralPath $taskPartPath -PathType Leaf)) { throw "Download the missing part: $($taskPart.name)" }
    if ((Get-Item -LiteralPath $taskPartPath).Length -ne $taskPart.size -or (Get-FileHash -LiteralPath $taskPartPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskPart.sha256) { throw "Part is damaged or incomplete: $($taskPart.name)" }
    $taskExpectedIndex++
}
if (Test-Path -LiteralPath $taskPayload -PathType Leaf) {
    if ((Get-FileHash -LiteralPath $taskPayload -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskManifest.sha256) { throw 'An incorrect payload already exists. Move it out of this folder before trying again.' }
} else {
    $taskOutput = [IO.File]::Create($taskTemporary)
    try {
        foreach ($taskPart in $taskManifest.parts) {
            Write-Output "Joining $($taskPart.name)..."
            $taskInput = [IO.File]::OpenRead((Join-Path $taskReleaseFolder $taskPart.name))
            try { $taskInput.CopyTo($taskOutput) } finally { $taskInput.Dispose() }
        }
    } finally { $taskOutput.Dispose() }
    if ((Get-FileHash -LiteralPath $taskTemporary -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskManifest.sha256) { throw 'The joined payload checksum failed. Do not run Setup.' }
    Move-Item -LiteralPath $taskTemporary -Destination $taskPayload
}
Write-Output 'All release parts and the joined application package passed SHA256 verification.'
Write-Output "Ready: $taskInstaller"
Write-Output 'Double-click Setup.exe and keep the joined .7z package beside it during installation.'
