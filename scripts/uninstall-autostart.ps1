# Remove the login autostart shortcut created by install-autostart.ps1
$ErrorActionPreference = 'Stop'
$startup = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $startup 'TVU-LMS-API.lnk'
if (Test-Path $lnk) {
    Remove-Item $lnk -Force
    Write-Host "removed: $lnk"
} else {
    Write-Host "nothing to remove ($lnk does not exist)"
}
