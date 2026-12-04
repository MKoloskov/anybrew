# Makes the data of the hosted app an exact copy of the data on this PC (task F1).
# Run from the repository:  powershell -File scripts\push-data.ps1 -Yes
#
# It writes a backup of the live database (a consistent copy, safe while the app runs), sends that
# copy and the folders `uploads` and `login-pictures` to the server, stops the app there, puts the
# new data in place of the old and starts the app again.
#
# EVERYTHING on the server is replaced: accounts, passwords, invites and whatever was entered on the
# site. The data it replaces is kept once, in /srv/anybrew/data-previous, until the next run.
# So it runs only with -Yes, and only after the owner has said so for this one run.
#
# Since 2026-12-04 the site is the master of the data (task F26): it holds accounts and entries that
# this PC does not have, and this script would delete them. It therefore also needs
# -OverwriteTheMaster, and it first copies the site's data to this PC with pull-data.ps1.
#
# The server must run the same version of the app as this PC, or a newer one: an older version
# refuses data from a newer one.
param(
  [switch]$Yes,
  [switch]$OverwriteTheMaster,
  [string]$Secrets = 'X:\Campaign Manager\misc',
  [string]$Tmp = 'X:\Campaign Manager\tmp'
)
$ErrorActionPreference = 'Stop'
if (-not $Yes) { throw 'This replaces all data on the server with the data of this PC. Run it again with -Yes to do that.' }
if (-not $OverwriteTheMaster) {
  throw 'The site is the master of the data since 2026-12-04: it holds accounts and entries this PC does not have, and this would delete them. To copy the site to this PC, run scripts\pull-data.ps1. To replace the site all the same, on the owner''s word for this one run, add -OverwriteTheMaster.'
}
# What is about to be replaced is first copied to this PC. If that fails, nothing is replaced.
& (Join-Path $PSScriptRoot 'pull-data.ps1') -Secrets $Secrets -Tmp $Tmp

$repo = Resolve-Path (Join-Path $PSScriptRoot '..')
$data = Join-Path $repo 'server\data'
# The address, the user, the key and the known host key of the server are in this file (create-server.ps1).
$server = 'anybrew'
$ssh = @('-F', (Join-Path $Secrets 'anybrew-ssh-config'))
function Invoke-Native([string]$Exe, [string[]]$Arguments) {
  & $Exe @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Exe failed ($LASTEXITCODE)" }
}

# 1. A consistent copy of the database, and one package of it with the pictures.
Push-Location $repo
try { Invoke-Native 'npm.cmd' @('run', 'backup') } finally { Pop-Location }
$copy = Get-ChildItem (Join-Path $data 'backups') -Filter 'anybrew-*.db' | Sort-Object Name | Select-Object -Last 1
Write-Host "Database copy: $($copy.Name)"

$stage = Join-Path $Tmp 'push-data'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force (Join-Path $stage 'data') | Out-Null
Copy-Item $copy.FullName (Join-Path $stage 'data\anybrew.db')
foreach ($folder in 'uploads', 'login-pictures') {
  $from = Join-Path $data $folder
  if (Test-Path $from) { Copy-Item $from (Join-Path $stage "data\$folder") -Recurse }
  else { New-Item -ItemType Directory (Join-Path $stage "data\$folder") | Out-Null }
}
$package = Join-Path $stage 'data.tar.gz'
Invoke-Native 'tar.exe' @('-czf', $package, '-C', $stage, 'data')

# 2. To the server, and in place of the data there.
Invoke-Native 'scp.exe' ($ssh + @($package, "${server}:/srv/anybrew/incoming/data.tar.gz"))
$swap = @'
set -e
cd /srv/anybrew
sudo rm -rf incoming/data
tar -xzf incoming/data.tar.gz -C incoming
running=no
if [ -f .env ] && [ -n "$(docker compose ps -q app 2>/dev/null)" ]; then running=yes; docker compose stop app; fi
sudo rm -rf data-previous
sudo mv data data-previous
sudo mv incoming/data data
sudo chown -R 1000:1000 data
rm incoming/data.tar.gz
if [ "$running" = yes ]; then docker compose start app; fi
echo "Data in place: $(sudo find data -type f | wc -l) files, database $(sudo stat -c %s data/anybrew.db) bytes. App was running: $running"
'@ -replace "`r`n", "`n"
# The script goes to the server from a file, through cmd: a PowerShell pipe would put a byte order
# mark before its first line, and `set -e` would be lost.
$scriptFile = Join-Path $stage 'swap.sh'
[System.IO.File]::WriteAllText($scriptFile, $swap, (New-Object System.Text.UTF8Encoding $false))
cmd /c "ssh -F `"$(Join-Path $Secrets 'anybrew-ssh-config')`" $server bash -s < `"$scriptFile`""
if ($LASTEXITCODE -ne 0) { throw "The swap on the server failed ($LASTEXITCODE). The old data is in /srv/anybrew/data or /srv/anybrew/data-previous." }

Remove-Item $stage -Recurse -Force
Write-Host 'Done. The site now holds the data of this PC.'
