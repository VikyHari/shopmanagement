# One-time: create the three owner logins on the live Cloudflare site. Each owner types their OWN password here (hidden,
# twice). Nothing is saved on this PC; the passwords go over https to your Worker, which stores only their hash.
#   .\create-owners.ps1 -Site https://cipl-outlet.<your-subdomain>.workers.dev
param([Parameter(Mandatory)][string]$Site)

$token = Read-Host "Setup token (the SETUP_TOKEN you stored with wrangler)" -AsSecureString
$tokenPlain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($token))

$names = @(@("vigneshwar", "Vigneshwar"), @("lakshman", "Lakshman"), @("elavarasan", "Elavarasan"))
$owners = @()
foreach ($n in $names) {
  Write-Host "`nOwner $($n[1]). Only $($n[1]) should type here."
  $u = Read-Host "  Username [$($n[0])]"; if (-not $u) { $u = $n[0] }
  while ($true) {
    $p1 = Read-Host "  Password (at least 10 characters, hidden)" -AsSecureString
    $p2 = Read-Host "  Type it again" -AsSecureString
    $a = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p1))
    $b = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p2))
    if ($a.Length -lt 10) { Write-Host "  Too short."; continue }
    if ($a -ne $b) { Write-Host "  The two did not match."; continue }
    break
  }
  $owners += @{ username = $u; fullName = $n[1]; password = $a }
}
$body = @{ owners = $owners } | ConvertTo-Json -Depth 4
try {
  $r = Invoke-RestMethod -Method Post -Uri "$($Site.TrimEnd('/'))/api/_setup/owners" -ContentType "application/json" `
    -Headers @{ "x-setup-token" = $tokenPlain; "x-requested-with" = "cipl" } -Body $body
  Write-Host "`nCreated: $($r.created -join ', '). Each owner now signs in with their own username and password."
} catch { Write-Host "`nFailed: $($_.ErrorDetails.Message)" }
