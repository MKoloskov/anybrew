# Copies the data of the hosted app to this PC (task F26). Nothing on the site is changed, and
# nothing in the live data of this PC.
# Run from the repository:  powershell -File scripts\pull-data.ps1
#
# Since 2026-12-04 the site is the master of the data: accounts, and everything typed there, exist
# on the server only. This copy is the backup of the site off the server until F2 is built.
#
# On the server it runs the app's own backup command (a consistent copy of the database, safe while
# the app runs; the server keeps the newest 30 in /srv/anybrew/data/backups). That copy and the
# folders `uploads` and `login-pictures` come to the target folder:
#   anybrew-site-<time>.db    one per run, the newest 30 are kept
#   uploads, login-pictures   every picture ever copied; never pruned
#   site-backup-log.txt       one line per run
#
# -Install sets up the Windows scheduled task "AnyBrew nightly site copy" (every night at -At, or at
# the next chance; only while you are logged in to Windows). -Remove takes it away.
param(
  [string]$Target = 'X:\Campaign Manager\backups\site',
  [string]$Secrets = 'X:\Campaign Manager\misc',
  [string]$Tmp = 'X:\Campaign Manager\tmp',
  [int]$Keep = 30,
  [string]$At = '03:30',
  [switch]$Install,
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'
$taskName = 'AnyBrew nightly site copy'

if ($Remove) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  Write-Output "Removed the task '$taskName'."
  return
}
if ($Install) {
  $script = $MyInvocation.MyCommand.Path
  $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -Target `"$Target`" -Secrets `"$Secrets`" -Tmp `"$Tmp`" -Keep $Keep"
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments -WorkingDirectory (Split-Path -Parent $PSScriptRoot)
  $trigger = New-ScheduledTaskTrigger -Daily -At $At
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
    -Description "AnyBrew: nightly copy of the site's database and pictures to $Target" -Force | Out-Null
  Write-Output "Task '$taskName' runs every day at $At and copies to $Target."
  return
}

$sshConfig = Join-Path $Secrets 'anybrew-ssh-config'
$server = 'anybrew'
New-Item -ItemType Directory -Force $Target | Out-Null
$log = Join-Path $Target 'site-backup-log.txt'
$stamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH-mm-ssZ')
$stage = Join-Path $Tmp "pull-data-$stamp"

try {
  New-Item -ItemType Directory -Force $stage | Out-Null

  # 1. On the server: a consistent copy of the database, then one package of it with the pictures.
  #    The package is written to the output, so nothing is left behind on the server.
  $remote = @'
set -e
cd /srv/anybrew
docker compose exec -T app node --import tsx src/backup.ts </dev/null >&2
copy=$(sudo ls data/backups | grep '^anybrew-.*\.db$' | sort | tail -n 1)
[ -n "$copy" ] || { echo 'No database copy on the server.' >&2; exit 1; }
folders=""
for f in uploads login-pictures; do if sudo test -d "data/$f"; then folders="$folders $f"; fi; done
sudo tar -czf - -C data --transform "s#^backups/$copy\$#anybrew.db#" "backups/$copy" $folders
'@ -replace "`r`n", "`n"
  # The script goes to the server from a file and the package comes back through cmd: a PowerShell
  # pipe would damage the bytes in both directions.
  $scriptFile = Join-Path $stage 'pull.sh'
  [System.IO.File]::WriteAllText($scriptFile, $remote, (New-Object System.Text.UTF8Encoding $false))
  $package = Join-Path $stage 'site.tar.gz'
  cmd /c "ssh -F `"$sshConfig`" $server bash -s < `"$scriptFile`" > `"$package`""
  if ($LASTEXITCODE -ne 0) { throw "The copy on the server failed ($LASTEXITCODE)." }

  # 2. Unpack and check before anything is put into the target folder.
  $unpacked = Join-Path $stage 'data'
  New-Item -ItemType Directory -Force $unpacked | Out-Null
  & tar.exe -xzf $package -C $unpacked
  if ($LASTEXITCODE -ne 0) { throw "The package from the server could not be unpacked ($LASTEXITCODE)." }
  $db = Join-Path $unpacked 'anybrew.db'
  if (-not (Test-Path $db)) { throw 'The package from the server holds no database.' }
  $head = New-Object byte[] 15
  $stream = [System.IO.File]::OpenRead($db)
  try { [void]$stream.Read($head, 0, 15) } finally { $stream.Close() }
  if ([System.Text.Encoding]::ASCII.GetString($head) -ne 'SQLite format 3') { throw 'The file from the server is not a database.' }

  # 3. Into the target folder: the database under its time, the pictures added to the ones there.
  $name = "anybrew-site-$stamp.db"
  Copy-Item $db (Join-Path $Target $name)
  $new = 0
  foreach ($folder in 'uploads', 'login-pictures') {
    $from = Join-Path $unpacked $folder
    if (-not (Test-Path $from)) { continue }
    $to = Join-Path $Target $folder
    New-Item -ItemType Directory -Force $to | Out-Null
    foreach ($file in Get-ChildItem $from -File -Recurse) {
      $dest = Join-Path $to $file.FullName.Substring($from.Length + 1)
      if (-not (Test-Path $dest)) {
        New-Item -ItemType Directory -Force (Split-Path -Parent $dest) | Out-Null
        Copy-Item $file.FullName $dest
        $new++
      }
    }
  }
  Get-ChildItem $Target -Filter 'anybrew-site-*.db' | Sort-Object Name -Descending | Select-Object -Skip $Keep | Remove-Item -Force

  $size = (Get-Item (Join-Path $Target $name)).Length
  $line = "$stamp  ok  $name  $size bytes  $new new pictures"
  Add-Content -Path $log -Value $line -Encoding utf8
  Write-Output "Site data copied to $Target\$name ($size bytes), $new new pictures."
}
catch {
  Add-Content -Path $log -Value "$stamp  FAILED  $($_.Exception.Message)" -Encoding utf8
  throw
}
finally {
  if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
}
