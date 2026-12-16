$HostName = "com.ulai.native_host"
$RegPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"

if (Test-Path $RegPath) {
  Remove-Item -Path $RegPath -Recurse -Force
  Write-Host "Native Messaging Host berhasil dihapus dari Registry ($RegPath)." -ForegroundColor Yellow
} else {
  Write-Host "Registry key tidak ditemukan ($RegPath)."
}
