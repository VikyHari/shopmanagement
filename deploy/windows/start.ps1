# Starts the whole system on the shop PC: API, web gateway, and the Cloudflare tunnel. Keeps them running.
# Run:  powershell -ExecutionPolicy Bypass -File deploy\windows\start.ps1
$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $root

# private settings
$cfg = @{}
$envFile = Join-Path $PSScriptRoot "shop.env"
if (Test-Path $envFile) {
  Get-Content $envFile | ForEach-Object { if ($_ -match '^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$' -and $_ -notmatch '^\s*#') { $cfg[$Matches[1]] = $Matches[2] } }
}
foreach ($k in $cfg.Keys) { if ($k -ne "CLOUDFLARE_TUNNEL_TOKEN" -and $cfg[$k]) { Set-Item -Path "env:$k" -Value $cfg[$k] } }
$env:NODE_ENV = "production"; $env:TRUST_PROXY = "1"; $env:PORT = "3000"; $env:GATEWAY_PORT = "8080"
if (-not $env:DB_PATH) { $env:DB_PATH = Join-Path $root "apps\api\data\cipl.db" }

if (-not (Test-Path (Join-Path $root "node_modules"))) { npm ci }
if (-not (Test-Path (Join-Path $root "apps\web\dist\index.html"))) { npm run build -w "@cipl/web" }

$logs = Join-Path $root "apps\api\data\logs"; New-Item -ItemType Directory -Force $logs | Out-Null
$tsx = Join-Path $root "node_modules\.bin\tsx.cmd"

function Start-Api {
  Start-Process -FilePath $tsx -ArgumentList "src/server.ts" -WorkingDirectory (Join-Path $root "apps\api") -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs "api.log") -RedirectStandardError (Join-Path $logs "api.err.log") -PassThru
}
function Start-Gateway {
  Start-Process -FilePath "node" -ArgumentList "deploy/windows/gateway.mjs" -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs "gateway.log") -RedirectStandardError (Join-Path $logs "gateway.err.log") -PassThru
}
function Start-Tunnel {
  if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) { return $null }
  $a = if ($cfg["CLOUDFLARE_TUNNEL_TOKEN"]) { @("tunnel", "run", "--token", $cfg["CLOUDFLARE_TUNNEL_TOKEN"]) } else { @("tunnel", "--url", "http://127.0.0.1:8080") }
  Start-Process -FilePath "cloudflared" -ArgumentList $a -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs "tunnel.log") -RedirectStandardError (Join-Path $logs "tunnel.err.log") -PassThru
}

$api = Start-Api; $gw = Start-Gateway; $tun = Start-Tunnel
Write-Host "Running. Open http://localhost:8080 on this PC. Public address: see apps\api\data\logs\tunnel.err.log (free address) or your Cloudflare domain."
if (-not $tun) { Write-Host "cloudflared is not installed, so there is no public address yet (see docs\GO_LIVE_SHOP_PC.md)." }
while ($true) {
  Start-Sleep -Seconds 15
  if ($api.HasExited) { $api = Start-Api }
  if ($gw.HasExited) { $gw = Start-Gateway }
  if ($tun -and $tun.HasExited) { $tun = Start-Tunnel }
}
