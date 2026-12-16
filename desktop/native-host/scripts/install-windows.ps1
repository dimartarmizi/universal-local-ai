param(
  [Parameter(Mandatory = $true)]
  [string]$ExtensionId
)

$ErrorActionPreference = "Stop"

$HostName = "com.ulai.native_host"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$NativeHostDir = Resolve-Path (Join-Path $ScriptDir "..")
$DistHostJs = Join-Path $NativeHostDir "dist\host.js"

if (-not (Test-Path $DistHostJs)) {
  Write-Error "dist\host.js belum ada. Jalankan 'npm run build' di root project terlebih dahulu."
}

$NodePath = (Get-Command node).Source
$LauncherBat = Join-Path $NativeHostDir "ulai-native-host.bat"
$ManifestPath = Join-Path $NativeHostDir "$HostName.json"

@"
@echo off
"$NodePath" "$DistHostJs" %*
"@ | Set-Content -Path $LauncherBat -Encoding ASCII

$Manifest = @{
  name = $HostName
  description = "Universal Local AI Agent Native Messaging Host"
  path = $LauncherBat
  type = "stdio"
  allowed_origins = @("chrome-extension://$ExtensionId/")
} | ConvertTo-Json -Depth 4

$Manifest | Set-Content -Path $ManifestPath -Encoding UTF8

$RegPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"
New-Item -Path $RegPath -Force | Out-Null
Set-ItemProperty -Path $RegPath -Name "(Default)" -Value $ManifestPath

$RepoRoot = Resolve-Path (Join-Path $NativeHostDir "..\..")
$ConfigPath = Join-Path $RepoRoot "agent.config.json"
$ExampleConfigPath = Join-Path $RepoRoot "agent.config.example.json"
if (-not (Test-Path $ConfigPath) -and (Test-Path $ExampleConfigPath)) {
  Copy-Item $ExampleConfigPath $ConfigPath
  Write-Host "  Config   : $ConfigPath (dibuat otomatis)" -ForegroundColor Cyan
}

Write-Host "Berhasil mendaftarkan Chrome Native Messaging Host!" -ForegroundColor Green
Write-Host "  Registry : $RegPath"
Write-Host "  Manifest : $ManifestPath"
Write-Host "  Launcher : $LauncherBat"
