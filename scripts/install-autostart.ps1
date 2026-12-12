# Install the data service to start automatically at login (current user, no admin).
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
# Removes itself with scripts\uninstall-autostart.ps1

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pythonw = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
if (-not $pythonw) {
    $python = (Get-Command python.exe).Source
    $pythonw = Join-Path (Split-Path $python) 'pythonw.exe'
}
if (-not (Test-Path $pythonw)) { throw "pythonw.exe not found: $pythonw" }

$startup = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $startup 'TVU-LMS-API.lnk'
$sh = New-Object -ComObject WScript.Shell
$s = $sh.CreateShortcut($lnk)
$s.TargetPath = $pythonw
$s.Arguments = '"' + (Join-Path $repo 'scrape\api.py') + '"'
$s.WorkingDirectory = $repo
$s.WindowStyle = 7
$s.Description = 'TVU LMS data service (HTTP API + hourly refresh)'
$s.Save()

Write-Host "installed: $lnk"
Write-Host "target   : $pythonw `"$repo\scrape\api.py`""
Write-Host ''
Write-Host 'It starts with the next login. Right now, start it with: scripts\serve.bat'
Write-Host 'API: http://127.0.0.1:8770/health'
