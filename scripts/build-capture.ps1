$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$outputDirectory = Join-Path $projectRoot 'resources\capture'
New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $compiler /nologo /target:exe /platform:x64 /optimize+ /reference:System.Web.Extensions.dll "/out:$outputDirectory\WorkfolioCapture.exe" (Join-Path $projectRoot 'native\CaptureHelper.cs')
if ($LASTEXITCODE -ne 0) { throw 'Native audio capture compilation failed.' }
