# Creates the server of the hosted app at Hetzner Cloud and points anybrew.quest at it (task F1).
# Run once, from the repository:  powershell -File scripts\create-server.ps1
#
# It creates: two SSH key pairs in the secrets folder (one for this PC, one for GitHub Actions),
# a firewall (SSH, HTTP, HTTPS, ping), one server set up by deploy\cloud-init.yml, and the DNS
# records of the domain. It refuses to run when a server of that name exists, and it deletes nothing.
# The server costs money from the moment it exists; it is removed in the Hetzner console.
param(
  [string]$Name = 'anybrew',
  [string]$Type = 'cx23',
  [string]$Location = 'nbg1',
  [string]$Domain = 'anybrew.quest',
  [string]$Secrets = 'X:\Campaign Manager\misc'
)
$ErrorActionPreference = 'Stop'

$api = 'https://api.hetzner.cloud/v1'
$token = (Get-Content (Join-Path $Secrets 'hetzner-token.txt') -Raw).Trim()
$headers = @{ Authorization = "Bearer $token" }
function Invoke-Hetzner([string]$Method, [string]$Path, $Body) {
  $call = @{ Uri = "$api/$Path"; Method = $Method; Headers = $headers }
  if ($null -ne $Body) { $call.Body = ($Body | ConvertTo-Json -Depth 8); $call.ContentType = 'application/json' }
  Invoke-RestMethod @call
}

if ((Invoke-Hetzner Get "servers?name=$Name").servers.Count -gt 0) { throw "A server named '$Name' already exists. Nothing was changed." }

# 1. The keys. The private halves stay in the secrets folder; only this PC and GitHub hold one each.
function New-KeyPair([string]$File, [string]$Comment) {
  if (-not (Test-Path $File)) {
    & ssh-keygen -q -t ed25519 -N '""' -C $Comment -f $File
    if ($LASTEXITCODE -ne 0) { throw "ssh-keygen failed for $File" }
    # OpenSSH refuses a private key that other accounts can read.
    & icacls $File /inheritance:r /grant:r "${env:USERNAME}:F" | Out-Null
  }
  (Get-Content "$File.pub" -Raw).Trim()
}
$pcKey = New-KeyPair (Join-Path $Secrets 'anybrew-pc') 'anybrew-pc'
$githubKey = New-KeyPair (Join-Path $Secrets 'anybrew-github') 'anybrew-github-actions'

$sshKey = (Invoke-Hetzner Get 'ssh_keys?name=anybrew-pc').ssh_keys | Select-Object -First 1
if (-not $sshKey) { $sshKey = (Invoke-Hetzner Post 'ssh_keys' @{ name = 'anybrew-pc'; public_key = $pcKey }).ssh_key }

# 2. The firewall: everything else that comes in is dropped.
$firewall = (Invoke-Hetzner Get 'firewalls?name=anybrew-web').firewalls | Select-Object -First 1
if (-not $firewall) {
  $anyone = @('0.0.0.0/0', '::/0')
  $rules = @(
    @{ direction = 'in'; protocol = 'tcp'; port = '22'; source_ips = $anyone; description = 'SSH (keys only)' },
    @{ direction = 'in'; protocol = 'tcp'; port = '80'; source_ips = $anyone; description = 'HTTP (redirect and certificates)' },
    @{ direction = 'in'; protocol = 'tcp'; port = '443'; source_ips = $anyone; description = 'HTTPS' },
    @{ direction = 'in'; protocol = 'udp'; port = '443'; source_ips = $anyone; description = 'HTTP/3' },
    @{ direction = 'in'; protocol = 'icmp'; source_ips = $anyone; description = 'ping' }
  )
  $firewall = (Invoke-Hetzner Post 'firewalls' @{ name = 'anybrew-web'; rules = $rules }).firewall
}

# 3. The server. cloud-init needs Unix line ends.
$cloudInit = (Get-Content (Join-Path $PSScriptRoot '..\deploy\cloud-init.yml') -Raw) -replace "`r`n", "`n"
$cloudInit = $cloudInit.Replace('__PC_KEY__', $pcKey).Replace('__GITHUB_KEY__', $githubKey)
$created = Invoke-Hetzner Post 'servers' @{
  name        = $Name
  server_type = $Type
  location    = $Location
  image       = 'ubuntu-24.04'
  ssh_keys    = @($sshKey.id)
  firewalls   = @(@{ firewall = $firewall.id })
  user_data   = $cloudInit
  public_net  = @{ enable_ipv4 = $true; enable_ipv6 = $true }
  labels      = @{ app = 'anybrew' }
}
$id = $created.server.id
Write-Host "Server $id is being created ..."
do {
  Start-Sleep -Seconds 5
  $server = (Invoke-Hetzner Get "servers/$id").server
} while ($server.status -ne 'running')
$ipv4 = $server.public_net.ipv4.ip
$ipv6 = ($server.public_net.ipv6.ip -replace '/64$', '') + '1'
Set-Content -Path (Join-Path $Secrets 'anybrew-server.txt') -Value $ipv4 -Encoding ascii
Write-Host "Server is running: $ipv4  $ipv6"

# 4. The domain and www point at the server.
foreach ($record in @(
    @{ name = '@'; type = 'A'; value = $ipv4 }, @{ name = '@'; type = 'AAAA'; value = $ipv6 },
    @{ name = 'www'; type = 'A'; value = $ipv4 }, @{ name = 'www'; type = 'AAAA'; value = $ipv6 })) {
  Invoke-Hetzner Post "zones/$Domain/rrsets" @{ name = $record.name; type = $record.type; ttl = 300; records = @(@{ value = $record.value }) } | Out-Null
  Write-Host "DNS: $($record.name) $($record.type) -> $($record.value)"
}

Write-Host ''
Write-Host 'The first boot installs Docker and takes a few minutes. It is done when this prints "ready":'
Write-Host "  ssh -i `"$Secrets\anybrew-pc`" -o UserKnownHostsFile=`"$Secrets\anybrew-known_hosts`" deploy@$ipv4 `"test -f /srv/anybrew/.server-ready && echo ready`""
