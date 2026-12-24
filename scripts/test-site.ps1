# The test site at https://test.anybrew.quest (task F16): a new version tried on a fresh copy of the
# site's data, on the server itself, before it goes to the live site.
# Run from the repository:
#   powershell -File scripts\test-site.ps1 -Up [-Ref wave-3]   builds the image of that commit, copies the
#                                                              live data, starts the test site
#   powershell -File scripts\test-site.ps1 -Down               stops it and deletes its copy of the data
#
# The live site is not changed: its app keeps running on its own data. The test app is a second
# container on a copy (/srv/anybrew/data-test: the database from a fresh backup, and the pictures).
# The upgrade of the database by the new version runs on that copy when the test app starts.
#
# The copy holds the real accounts and content, so the test site is closed by a key of its own, in front
# of the app's login: it answers "Not found" until the browser has opened the link with the key once
# (the link is printed at the end of -Up). The key is kept on the server only, in /srv/anybrew/test-site.key.
# A key in a cookie, not a browser password: Safari does not send those with the live connection.
param(
  [switch]$Up,
  [switch]$Down,
  [string]$Ref = 'HEAD',
  [string]$Domain = 'anybrew.quest',
  [string]$Secrets = 'X:\Campaign Manager\misc',
  [string]$Tmp = 'X:\Campaign Manager\tmp'
)
$ErrorActionPreference = 'Stop'
if ($Up -eq $Down) { throw 'Give either -Up or -Down.' }

$repo = Resolve-Path (Join-Path $PSScriptRoot '..')
$sshConfig = Join-Path $Secrets 'anybrew-ssh-config'
$server = 'anybrew'
$ssh = @('-F', $sshConfig)
$hostName = "test.$Domain"

function Invoke-Remote([string]$Script, [string]$Name) {
  # From a file, through cmd: a PowerShell pipe would put a byte order mark before the first line.
  $file = Join-Path $Tmp $Name
  [System.IO.File]::WriteAllText($file, ($Script -replace "`r`n", "`n"), (New-Object System.Text.UTF8Encoding $false))
  cmd /c "ssh -F `"$sshConfig`" $server bash -s < `"$file`""
  if ($LASTEXITCODE -ne 0) { throw "The step on the server failed ($LASTEXITCODE)." }
}

# Takes the block of the test site out of the server's Caddy file and, with -Up, writes it anew.
# The file is written in place (the container holds this very file) and checked before Caddy reads it.
$caddy = @'
set -e
cd /srv/anybrew
cp Caddyfile Caddyfile.before-test
sed '/^# >>> test site/,/^# <<< test site/d' Caddyfile.before-test > Caddyfile.new
if [ "__UP__" = "1" ]; then
  key=$(cat test-site.key)
  cat >> Caddyfile.new <<EOF
# >>> test site (scripts/test-site.ps1; not in the repository)
__HOST__ {
	encode zstd gzip
	header X-Robots-Tag "noindex, nofollow"
	header Strict-Transport-Security "max-age=31536000"
	@key query key=$key
	handle @key {
		header Set-Cookie "testgate=$key; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=Lax"
		redir * / 302
	}
	@in header_regexp Cookie (^|;\s*)testgate=$key(;|\$)
	handle @in {
		reverse_proxy anybrew-test:3001
	}
	handle {
		respond "Not found" 404
	}
}
# <<< test site
EOF
fi
cat Caddyfile.new > Caddyfile
if ! docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile </dev/null >/dev/null 2>&1; then
  cat Caddyfile.before-test > Caddyfile
  rm -f Caddyfile.new
  echo 'The new Caddy file was refused; the old one is back and nothing changed.' >&2
  exit 1
fi
rm -f Caddyfile.new
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile </dev/null >/dev/null 2>&1
'@

if ($Down) {
  Invoke-Remote (@'
set -e
cd /srv/anybrew
if [ -f compose.test.yml ] && [ -f .env.test ]; then
  docker compose -f compose.test.yml --env-file .env.test down </dev/null
fi
'@ + "`n" + ($caddy -replace '__UP__', '0' -replace '__HOST__', $hostName) + "`n" + @'
sudo rm -rf /srv/anybrew/data-test
echo 'The test site is stopped and its copy of the data is deleted.'
'@) 'test-site-down.sh'
  return
}

# 1. The address: test.<domain> points where the domain points.
$api = 'https://api.hetzner.cloud/v1'
$token = (Get-Content (Join-Path $Secrets 'hetzner-token.txt') -Raw).Trim()
$headers = @{ Authorization = "Bearer $token" }
$sets = (Invoke-RestMethod -Uri "$api/zones/$Domain/rrsets?per_page=100" -Headers $headers).rrsets
foreach ($type in 'A', 'AAAA') {
  if ($sets | Where-Object { $_.name -eq 'test' -and $_.type -eq $type }) { continue }
  $root = $sets | Where-Object { $_.name -eq '@' -and $_.type -eq $type } | Select-Object -First 1
  if (-not $root) { continue }
  $body = @{ name = 'test'; type = $type; ttl = 300; records = @(@{ value = $root.records[0].value }) } | ConvertTo-Json -Depth 8
  Invoke-RestMethod -Uri "$api/zones/$Domain/rrsets" -Method Post -Headers $headers -Body $body -ContentType 'application/json' | Out-Null
  Write-Host "DNS: test $type -> $($root.records[0].value)"
}

# 2. The image of the commit, built on the server as a deployment builds it.
Push-Location $repo
try {
  $commit = (git rev-parse --short $Ref).Trim()
  if ($LASTEXITCODE -ne 0) { throw "No commit '$Ref'." }
  $image = "anybrew:$commit"
  # An image of this commit that is already there is used as it is, so the name of an image in use
  # (the live site's, too) is not moved to a new build.
  & ssh.exe @ssh $server "docker image inspect $image >/dev/null 2>&1"
  if ($LASTEXITCODE -eq 0) { Write-Host "The image $image is already on the server." }
  else {
    Write-Host "Building the image of commit $commit ($Ref) ..."
    cmd /c "git archive --format=tar.gz $commit | ssh -F `"$sshConfig`" $server `"docker build -q -t $image -`""
    if ($LASTEXITCODE -ne 0) { throw "The image build failed ($LASTEXITCODE). Nothing was changed." }
  }
  & scp.exe @ssh -q deploy/compose.test.yml "${server}:/srv/anybrew/compose.test.yml"
  if ($LASTEXITCODE -ne 0) { throw "Copying the compose file failed ($LASTEXITCODE)." }
}
finally { Pop-Location }

# 3. A fresh copy of the live data, the test app on it, the key and the Caddy block.
Invoke-Remote ((@'
set -e
cd /srv/anybrew
if [ ! -f test-site.key ]; then (umask 077; openssl rand -hex 16 > test-site.key); fi
if [ -f .env.test ]; then docker compose -f compose.test.yml --env-file .env.test down </dev/null; fi

# The copy: a consistent backup of the live database (safe while the live app runs), and the pictures.
docker compose exec -T app node --import tsx src/backup.ts </dev/null >&2
copy=$(sudo ls data/backups | grep '^anybrew-.*\.db$' | sort | tail -n 1)
[ -n "$copy" ] || { echo 'No database copy on the server.' >&2; exit 1; }
sudo rm -rf data-test
sudo mkdir -p data-test
sudo cp "data/backups/$copy" data-test/anybrew.db
for f in uploads login-pictures; do if sudo test -d "data/$f"; then sudo cp -a "data/$f" data-test/; fi; done
sudo chown -R 1000:1000 data-test
echo "The test site starts on a copy of the live data: $copy"

echo 'ANYBREW_TEST_IMAGE=__IMAGE__' > .env.test
docker compose -f compose.test.yml --env-file .env.test up -d </dev/null
for i in $(seq 1 30); do
  if curl -fsS -o /dev/null http://127.0.0.1:3002/; then echo 'The test app answers.'; break; fi
  if [ $i = 30 ]; then
    echo 'The test app does not answer. Its last lines:'
    docker compose -f compose.test.yml --env-file .env.test logs --tail 60 </dev/null
    exit 1
  fi
  sleep 2
done
docker compose -f compose.test.yml --env-file .env.test logs --tail 20 </dev/null | grep -i 'schema' || true
'@ -replace '__IMAGE__', $image) + "`n" + ($caddy -replace '__UP__', '1' -replace '__HOST__', $hostName) + "`n" + @'
echo "Open once in the browser: https://__HOST__/?key=$(cat test-site.key)"
'@ -replace '__HOST__', $hostName) 'test-site-up.sh'

Write-Host "Done. https://$hostName runs commit $commit on a copy of the live data."
