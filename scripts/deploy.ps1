# Puts the committed code of the current branch on the server at anybrew.quest (tasks F1 and F16).
# Run from the repository:  powershell -File scripts\deploy.ps1
#
# The site is the master of the data (accounts, and everything typed there), so a new version goes on
# it in this order, and goes back by itself when a check fails:
#   1. The image of the last commit is built on the server while the old version still runs.
#      Changes that are not committed are not deployed.
#   2. The site's data is copied to this PC (scripts\pull-data.ps1).
#   3. The app is stopped and its database is copied as it stands, to /srv/anybrew/pre-release/<time>-<commit>
#      (the newest 5 are kept). Nothing can be written between this copy and the new version.
#   4. The new version starts. Its table migrations and schema changes run at that start.
#   5. Checks: the app answers; the numbers of accounts, memberships, entries, links and logged changes
#      are the same as before; the schema audit finds nothing.
#   6. If a check fails: the app is stopped, the copy of step 3 and the image before go back, and the
#      site runs as it did. The database the failed version left is kept beside the copy.
# The site is away for the time of steps 3 to 5, under a minute.
#
# To go back by hand later: see the README ("To go back one version"). The old version does not start
# on a database the new one has upgraded, so the image and the copy of step 3 go back together, and
# what was typed since the deployment is lost.
#
# -TestSite runs the same steps on the test site (scripts\test-site.ps1) and its copy of the data.
# -SimulateFailure makes step 5 fail on purpose, to try the way back; it is refused on the live site.
#
# Deployment runs from this PC only (owner, 2026-11-28): the key to the server is in the secrets
# folder and nowhere else.
param(
  [string]$Secrets = 'X:\Campaign Manager\misc',
  [string]$Tmp = 'X:\Campaign Manager\tmp',
  [string]$Ref = 'HEAD',
  [switch]$TestSite,
  [switch]$SimulateFailure,
  # The live site takes the branch main only. This switch lifts that, on the owner's word for that run.
  [switch]$AnyBranch
)
$ErrorActionPreference = 'Stop'

$repo = Resolve-Path (Join-Path $PSScriptRoot '..')
# The address, the user, the key and the known host key of the server are in this file (create-server.ps1).
$sshConfig = Join-Path $Secrets 'anybrew-ssh-config'
$server = 'anybrew'
$ssh = @('-F', $sshConfig)

if ($SimulateFailure -and -not $TestSite) { throw '-SimulateFailure is for the test site only (-TestSite).' }

Push-Location $repo
try {
  $commit = (git rev-parse --short $Ref).Trim()
  if ($LASTEXITCODE -ne 0) { throw "No commit '$Ref'." }
  $branch = (git rev-parse --abbrev-ref HEAD).Trim()
  if (-not $TestSite) {
    if ($Ref -ne 'HEAD') { throw 'The live site takes the last commit of the current branch; -Ref is for the test site.' }
    if ($branch -ne 'main' -and -not $AnyBranch) { throw "The live site takes the branch main; this is '$branch'. Nothing was changed." }
    if (git status --porcelain) { Write-Warning 'There are changes that are not committed. They are NOT deployed.' }
  }
  $image = "anybrew:$commit"
  $where = if ($TestSite) { 'the TEST site' } else { 'the live site' }
  Write-Host "Deploying commit $commit to $where ..."

  # 1. The source goes as one archive straight into the image build. cmd keeps the bytes as they are;
  #    a PowerShell pipe would damage them.
  #    An image of this commit that is already there is used as it is: what was tried on the test site
  #    is what goes live, and the name of an image in use is not moved to a new build.
  & ssh.exe @ssh $server "docker image inspect $image >/dev/null 2>&1"
  if ($LASTEXITCODE -eq 0) { Write-Host "The image $image is already on the server." }
  else {
    cmd /c "git archive --format=tar.gz $commit | ssh -F `"$sshConfig`" $server `"docker build -q -t $image -`""
    if ($LASTEXITCODE -ne 0) { throw "The image build failed ($LASTEXITCODE). The site still runs the version before." }
  }

  if (-not $TestSite) {
    # The compose file and the Caddy settings. The Caddy file goes beside the one in use and is put in
    # place on the server, so the block of the test site (not in the repository) is kept.
    & scp.exe @ssh -q deploy/compose.yml "${server}:/srv/anybrew/compose.yml"
    if ($LASTEXITCODE -ne 0) { throw "Copying the compose file failed ($LASTEXITCODE)." }
    & scp.exe @ssh -q deploy/Caddyfile "${server}:/srv/anybrew/Caddyfile.repo"
    if ($LASTEXITCODE -ne 0) { throw "Copying the Caddy file failed ($LASTEXITCODE)." }
  }
}
finally { Pop-Location }

# 2. The copy of the site's data on this PC, made just before the app is stopped.
if (-not $TestSite) {
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'pull-data.ps1') -Secrets $Secrets -Tmp $Tmp
  if ($LASTEXITCODE -ne 0) { throw "The copy of the site's data to this PC failed ($LASTEXITCODE). The site still runs the version before." }
}

# 3 to 6, on the server.
$release = @'
set -e
cd /srv/anybrew
IMAGE='__IMAGE__'
COMMIT='__COMMIT__'
FAIL='__FAIL__'
if [ '__TEST__' = '1' ]; then
  DC='docker compose -f compose.test.yml --env-file .env.test'; SVC=anybrew-test; DATA=data-test
  ENVF=.env.test; VAR=ANYBREW_TEST_IMAGE; PORT=3002; KEEPDIR=pre-release-test
else
  DC='docker compose'; SVC=app; DATA=data; ENVF=.env; VAR=ANYBREW_IMAGE; PORT=3001; KEEPDIR=pre-release
fi
[ -f "$ENVF" ] || { echo "No $ENVF on the server: nothing runs there yet." >&2; exit 1; }

counts() {
  $DC exec -T $SVC node -e "const D=require('better-sqlite3');const d=new D(process.env.DB_FILE,{readonly:true});console.log(['users','members','entities','links','changes'].map(t=>t+'='+d.prepare('select count(*) c from '+t).get().c).join(' '))" </dev/null
}
answers() {
  for i in $(seq 1 30); do
    if curl -fsS -o /dev/null http://127.0.0.1:$PORT/ 2>/dev/null; then return 0; fi
    sleep 2
  done
  return 1
}

if [ '__TEST__' != '1' ]; then
  # The Caddy file of the repository, with the block of the test site kept; checked before it is used.
  cp Caddyfile Caddyfile.before-deploy
  { cat Caddyfile.repo; sed -n '/^# >>> test site/,/^# <<< test site/p' Caddyfile.before-deploy; } > Caddyfile.new
  cat Caddyfile.new > Caddyfile
  if docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile </dev/null >/dev/null 2>&1; then
    docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile </dev/null >/dev/null 2>&1 || true
  else
    cat Caddyfile.before-deploy > Caddyfile
    echo 'The new Caddy file was refused; the old one stays in use.' >&2
  fi
  rm -f Caddyfile.new Caddyfile.repo
fi

before=$(counts)
echo "Before: $before"

# 3. Stop, and copy the database as it stands.
stamp=$(date -u +%Y-%m-%dT%H-%M-%SZ)
keep="$KEEPDIR/$stamp-$COMMIT"
mkdir -p "$keep"
$DC stop $SVC </dev/null
for f in anybrew.db anybrew.db-wal anybrew.db-shm; do
  if sudo test -f "$DATA/$f"; then sudo cp -p "$DATA/$f" "$keep/$f"; fi
done
sudo test -s "$keep/anybrew.db" || { echo 'The copy of the database is missing. The old version is started again.' >&2; $DC start $SVC </dev/null; exit 1; }
cp "$ENVF" "$keep/env"
echo "The database as it was: /srv/anybrew/$keep"

back() {
  echo "CHECK FAILED: $1" >&2
  echo 'Going back to the version and the database before ...' >&2
  $DC logs --tail 40 $SVC </dev/null >&2 || true
  $DC stop $SVC </dev/null || true
  mkdir -p "$keep/failed"
  for f in anybrew.db anybrew.db-wal anybrew.db-shm; do
    if sudo test -f "$DATA/$f"; then sudo mv "$DATA/$f" "$keep/failed/$f"; fi
    if sudo test -f "$keep/$f"; then sudo cp -p "$keep/$f" "$DATA/$f"; fi
  done
  cp "$keep/env" "$ENVF"
  $DC up -d </dev/null
  if answers; then echo "The site runs again as before: $(counts)" >&2; else echo 'THE OLD VERSION DOES NOT ANSWER EITHER. The site is down.' >&2; fi
  exit 1
}

# 4. The new version.
if [ '__TEST__' != '1' ]; then cp "$ENVF" "$ENVF.previous"; fi
echo "$VAR=$IMAGE" > "$ENVF"
$DC up -d --remove-orphans </dev/null || back 'the new version could not be started'

# 5. The checks.
answers || back 'the app does not answer'
$DC logs --tail 30 $SVC </dev/null 2>&1 | grep 'Schema:' || true
after=$(counts) || back 'the database could not be read'
echo "After:  $after"
[ "$before" = "$after" ] || back "the counts differ (before: $before; after: $after)"
audit=$($DC exec -T $SVC node --import tsx src/schema-tool.ts audit </dev/null 2>&1) || back "the schema audit failed: $audit"
echo "$audit" | grep -q 'Nothing is stored under an id that no schema knows' || back "the schema audit found something: $audit"
[ "$FAIL" != '1' ] || back 'a failure simulated on purpose (-SimulateFailure)'
echo 'All checks passed.'

# Keep the newest 5 copies. Keep the images in use, the one before and the one of the test site.
ls -1d "$KEEPDIR"/*/ 2>/dev/null | sort | head -n -5 | while read -r old; do sudo rm -rf "$old"; done
keepimg="$(cat .env .env.previous .env.test 2>/dev/null | cut -d= -f2)"
for old in $(docker image ls anybrew --format '{{.Repository}}:{{.Tag}}'); do
  echo "$keepimg" | grep -qx "$old" || docker image rm "$old" >/dev/null 2>&1 || true
done
docker builder prune -f --filter until=168h >/dev/null 2>&1 || true
'@
$release = $release -replace '__IMAGE__', $image -replace '__COMMIT__', $commit `
  -replace '__TEST__', $(if ($TestSite) { '1' } else { '0' }) -replace '__FAIL__', $(if ($SimulateFailure) { '1' } else { '0' })
$release = $release -replace "`r`n", "`n"
# The script goes to the server from a file, through cmd: a PowerShell pipe would put a byte order
# mark before its first line, and `set -e` would be lost.
$scriptFile = Join-Path $Tmp 'deploy-release.sh'
[System.IO.File]::WriteAllText($scriptFile, $release, (New-Object System.Text.UTF8Encoding $false))
cmd /c "ssh -F `"$sshConfig`" $server bash -s < `"$scriptFile`""
if ($LASTEXITCODE -ne 0) { throw "The deployment did not go through ($LASTEXITCODE). Read the lines above: either nothing was changed, or the site went back to the version and the database before." }

$address = if ($TestSite) { 'https://test.anybrew.quest' } else { 'https://anybrew.quest' }
Write-Host "Done. $address runs commit $commit."
