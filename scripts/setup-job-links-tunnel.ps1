[CmdletBinding()]
param(
    [string]$TunnelId,
    [string]$TunnelClientPath,
    [string]$WorkfolioPath,
    [switch]$ReplaceRuntimeKey,
    [switch]$Run
)

$ErrorActionPreference = 'Stop'
$dataDirectory = Join-Path $env:LOCALAPPDATA 'Workfolio\MCP'
$tokenFile = Join-Path $dataDirectory 'token'
$keyFile = Join-Path $dataDirectory 'openai-key.xml'
$configFile = Join-Path $dataDirectory 'tunnel.json'
$taskName = 'Workfolio Job Links Tunnel'

if ($Run) {
    $config = Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
    if ($config.workfolioPath) {
        $processName = [IO.Path]::GetFileNameWithoutExtension($config.workfolioPath)
        $workfolio = Get-Process -Name $processName -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -eq $config.workfolioPath }
        if (!$workfolio) { Start-Process -FilePath $config.workfolioPath }
    }
    # Workfolio may be opened manually later in the sign-in session.
    while ($true) {
        $connection = [Net.Sockets.TcpClient]::new()
        try { $connection.Connect('127.0.0.1', 47451); break }
        catch [Net.Sockets.SocketException] { Start-Sleep -Seconds 5 }
        finally { $connection.Dispose() }
    }
    $apiKey = Import-Clixml -LiteralPath $keyFile
    $env:CONTROL_PLANE_API_KEY = [pscredential]::new('Workfolio', $apiKey).GetNetworkCredential().Password
    $env:CONTROL_PLANE_TUNNEL_ID = $config.tunnelId
    $env:WORKFOLIO_MCP_TOKEN = [IO.File]::ReadAllText($tokenFile).Trim()
    $env:MCP_EXTRA_HEADERS = 'X-Workfolio-MCP-Token: env:WORKFOLIO_MCP_TOKEN'
    $env:MCP_OAUTH_DISCOVERY = 'disabled'
    $env:MCP_SERVER_URL = 'http://127.0.0.1:47451/mcp'
    & $config.tunnelClientPath run
    exit $LASTEXITCODE
}

$previous = if (Test-Path -LiteralPath $configFile) { Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json }
if (!$TunnelId) { $TunnelId = $previous.tunnelId }
if (!$TunnelId) { $TunnelId = Read-Host 'OpenAI Secure MCP Tunnel ID' }
$TunnelId = $TunnelId.Trim()
if ($TunnelId -cnotmatch '^tunnel_(?:[a-z0-9]{4}_)?[a-z0-9]{32}$') { throw 'Enter the complete tunnel ID from OpenAI Platform.' }

if (!$TunnelClientPath) { $TunnelClientPath = $previous.tunnelClientPath }
if (!$TunnelClientPath) {
    $client = Get-Command tunnel-client.exe, tunnel-client-runtime.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($client) { $TunnelClientPath = $client.Source }
    else { $TunnelClientPath = (Read-Host 'Full path to tunnel-client.exe').Trim('"') }
}
if (!(Test-Path -LiteralPath $TunnelClientPath -PathType Leaf)) { throw 'Install the OpenAI tunnel client and supply its .exe path.' }
$TunnelClientPath = (Resolve-Path -LiteralPath $TunnelClientPath).ProviderPath

if (!$WorkfolioPath) { $WorkfolioPath = $previous.workfolioPath }
if (!$WorkfolioPath) {
    $installed = Join-Path $env:LOCALAPPDATA 'Programs\Workfolio\Workfolio.exe'
    if (Test-Path -LiteralPath $installed -PathType Leaf) { $WorkfolioPath = $installed }
}
if ($WorkfolioPath) { $WorkfolioPath = (Resolve-Path -LiteralPath $WorkfolioPath).ProviderPath }

New-Item -Path $dataDirectory -ItemType Directory -Force | Out-Null
if ($ReplaceRuntimeKey -or !(Test-Path -LiteralPath $keyFile) -or ($previous -and $previous.tunnelId -ne $TunnelId)) {
    $key = Read-Host 'OpenAI Tunnel runtime API key' -AsSecureString
    if (!$key.Length) { throw 'Enter a runtime API key for the tunnel.' }
    $key | Export-Clixml -LiteralPath $keyFile
}
if (!(Test-Path -LiteralPath $tokenFile)) {
    $token = $env:WORKFOLIO_MCP_TOKEN
    if ($token -cnotmatch '^[A-Za-z0-9._~-]{32,512}$') {
        $bytes = New-Object byte[] 32
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        $token = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
    }
    [IO.File]::WriteAllText($tokenFile, $token)
}

@{
    tunnelId = $TunnelId
    tunnelClientPath = $TunnelClientPath
    workfolioPath = $WorkfolioPath
} | ConvertTo-Json | Set-Content -LiteralPath $configFile -Encoding UTF8

$launcher = Join-Path $dataDirectory 'run-tunnel.ps1'
if ($PSCommandPath -ne $launcher) { Copy-Item -LiteralPath $PSCommandPath -Destination $launcher -Force }
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$action = New-ScheduledTaskAction -Execute $powershell -Argument ('-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "' + $launcher + '" -Run')
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive
$taskOptions = @{
    ExecutionTimeLimit = [TimeSpan]::Zero
    RestartCount = 10
    RestartInterval = New-TimeSpan -Minutes 1
    MultipleInstances = 'IgnoreNew'
    AllowStartIfOnBatteries = $true
    DontStopIfGoingOnBatteries = $true
    StartWhenAvailable = $true
}
$settings = New-ScheduledTaskSettingsSet @taskOptions
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
if ((Get-ScheduledTask -TaskName $taskName).State -eq 'Running') { Stop-ScheduledTask -TaskName $taskName }
Start-ScheduledTask -TaskName $taskName
Write-Output 'Windows will start the Workfolio tunnel at sign-in. Open or restart Workfolio once to load the saved token.'
