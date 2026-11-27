# Sets up the nightly backup on this PC (task F8): a Windows scheduled task "AnyBrew nightly backup"
# that runs `npm run backup:copy` every night at 03:00. It writes a backup of the live database and
# pictures and copies it to X:\Campaign Manager\backups (or the folder given with -Target).
# If the PC is off or asleep at 03:00, the task runs as soon as it can. It runs only while you are
# logged in to Windows. Each run adds a line to backup-log.txt in the target folder.
#
# Run once in PowerShell from the repository folder:
#   powershell -ExecutionPolicy Bypass -File scripts\install-backup-task.ps1
# Run it again to change the time or the folder; -Remove takes the task away.
param(
  [string]$Target = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'backups'),
  [string]$At = '03:00',
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'
$name = 'AnyBrew nightly backup'
$repo = Split-Path -Parent $PSScriptRoot

if ($Remove) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false
  Write-Output "Removed the task '$name'."
  return
}

$npm = (Get-Command npm.cmd).Source
$command = "cd /d `"$repo`" && `"$npm`" run backup:copy -- `"$Target`""
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c $command" -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
  -Description "AnyBrew: nightly backup of the live database and pictures to $Target" -Force | Out-Null

Write-Output "Task '$name' runs every day at $At and copies to $Target."
Write-Output "Try it now with: Start-ScheduledTask -TaskName '$name'  (then look at $Target\backup-log.txt)"
