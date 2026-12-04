# Puts the committed code of the current branch on the server at anybrew.quest (task F1).
# Run from the repository:  powershell -File scripts\deploy.ps1
#
# It sends the files of the last commit to the server, builds the image there, and restarts the site
# on it. Changes that are not committed are not deployed. The data on the server is not touched; a
# table migration or a schema change of the new version runs when the app starts, after its own copy
# of the database. The image before this one stays on the server, named in /srv/anybrew/.env.previous.
#
# Deployment runs from this PC only (owner, 2026-11-28): the key to the server is in the secrets
# folder and nowhere else.
param(
  [string]$Secrets = 'X:\Campaign Manager\misc',
  [string]$Tmp = 'X:\Campaign Manager\tmp'
)
$ErrorActionPreference = 'Stop'

$repo = Resolve-Path (Join-Path $PSScriptRoot '..')
# The address, the user, the key and the known host key of the server are in this file (create-server.ps1).
$sshConfig = Join-Path $Secrets 'anybrew-ssh-config'
$server = 'anybrew'
$ssh = @('-F', $sshConfig)

Push-Location $repo
try {
  $commit = (git rev-parse --short HEAD).Trim()
  $branch = (git rev-parse --abbrev-ref HEAD).Trim()
  if (git status --porcelain) { Write-Warning 'There are changes that are not committed. They are NOT deployed.' }
  $image = "anybrew:$commit"
  Write-Host "Deploying commit $commit of $branch ..."

  # 1. The source goes as one archive straight into the image build. cmd keeps the bytes as they are;
  #    a PowerShell pipe would damage them.
  cmd /c "git archive --format=tar.gz HEAD | ssh -F `"$sshConfig`" $server `"docker build -q -t $image -`""
  if ($LASTEXITCODE -ne 0) { throw "The image build failed ($LASTEXITCODE). The site still runs the version before." }

  # 2. The compose file and the Caddy settings.
  & scp.exe @ssh -q deploy/compose.yml deploy/Caddyfile "${server}:/srv/anybrew/"
  if ($LASTEXITCODE -ne 0) { throw "Copying the compose file failed ($LASTEXITCODE)." }
}
finally { Pop-Location }

# 3. Restart on the new image and wait until the app answers.
$restart = @"
set -e
cd /srv/anybrew
if [ -f .env ]; then cp .env .env.previous; fi
echo 'ANYBREW_IMAGE=$image' > .env
docker compose up -d --remove-orphans
# </dev/null: without it the command would read the rest of this script as its input.
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile </dev/null >/dev/null 2>&1 || true
for i in `$(seq 1 30); do
  if curl -fsS -o /dev/null http://127.0.0.1:3001/; then echo 'The app answers.'; break; fi
  if [ `$i = 30 ]; then echo 'The app does not answer. Its last lines:'; docker compose logs --tail 60 app; exit 1; fi
  sleep 2
done
# Keep this image and the one before; remove older ones.
keep="`$(cat .env .env.previous 2>/dev/null | cut -d= -f2)"
for old in `$(docker image ls anybrew --format '{{.Repository}}:{{.Tag}}'); do
  echo "`$keep" | grep -qx "`$old" || docker image rm "`$old" >/dev/null
done
docker builder prune -f --filter until=168h >/dev/null
"@ -replace "`r`n", "`n"
# The script goes to the server from a file, through cmd: a PowerShell pipe would put a byte order
# mark before its first line, and `set -e` would be lost.
$scriptFile = Join-Path $Tmp 'deploy-restart.sh'
[System.IO.File]::WriteAllText($scriptFile, $restart, (New-Object System.Text.UTF8Encoding $false))
cmd /c "ssh -F `"$sshConfig`" $server bash -s < `"$scriptFile`""
if ($LASTEXITCODE -ne 0) { throw "The restart on the server failed ($LASTEXITCODE). To go back: copy /srv/anybrew/.env.previous over .env there and run 'docker compose up -d'." }

Write-Host "Done. https://anybrew.quest runs commit $commit."
