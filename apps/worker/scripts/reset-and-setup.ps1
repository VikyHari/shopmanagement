# ERASES ALL DATA on the live site (sales, stock, cash, audit, every login) and starts again with:
#   * a shared Super admin login (asks which owner is using it, every time), and
#   * one Cashier login for each person you name (the owners become cashiers).
# There is NO undo. Each person types their OWN password here (hidden, twice). Nothing is saved on this PC.
#   .\reset-and-setup.ps1 -Site https://cipl-outlet.<your-subdomain>.workers.dev
param([Parameter(Mandatory)][string]$Site)
function Plain($s) { [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)) }
function NewPassword($who) {
  while ($true) {
    $a = Plain (Read-Host "  Password for $who (at least 10 characters, hidden)" -AsSecureString)
    $b = Plain (Read-Host "  Type it again" -AsSecureString)
    if ($a.Length -lt 10) { Write-Host "  Too short."; continue }
    if ($a -ne $b) { Write-Host "  The two did not match."; continue }
    return $a
  }
}
Write-Host "`nThis will ERASE ALL DATA on $Site and cannot be undone." -ForegroundColor Red
if ((Read-Host "Type ERASE EVERYTHING to continue") -cne "ERASE EVERYTHING") { Write-Host "Stopped. Nothing was changed."; exit }
$tokenPlain = Plain (Read-Host "Setup token" -AsSecureString)

$accounts = @()
Write-Host "`nSuper admin login (shared; it asks which owner is using it)"
$u = Read-Host "  Username [superadmin]"; if (-not $u) { $u = "superadmin" }
$accounts += @{ username = $u; fullName = "Super Admin"; password = (NewPassword "the super admin"); role = "super_admin" }
if ((Read-Host "`nAdd a second super admin login, so two different accounts can approve each other's work? (y/n)") -eq "y") {
  $u = Read-Host "  Username [superadmin2]"; if (-not $u) { $u = "superadmin2" }
  $accounts += @{ username = $u; fullName = "Super Admin Two"; password = (NewPassword "the second super admin"); role = "super_admin" }
}
foreach ($n in @(@("vigneshwar", "Vigneshwar"), @("lakshman", "Lakshman"), @("elavarasan", "Elavarasan"))) {
  Write-Host "`nCashier login for $($n[1]). Only $($n[1]) should type here."
  $u = Read-Host "  Username [$($n[0])]"; if (-not $u) { $u = $n[0] }
  $accounts += @{ username = $u; fullName = $n[1]; password = (NewPassword $n[1]); role = "cashier" }
}
$h = @{ "x-setup-token" = $tokenPlain; "x-requested-with" = "cipl" }
$base = $Site.TrimEnd('/') + "/api/_setup"
try {
  $r = Invoke-RestMethod -Method Post -Uri "$base/reset" -ContentType "application/json" -Headers $h -Body '{"confirm":"ERASE EVERYTHING"}'
  Write-Host "`n$($r.message)"
  $r = Invoke-RestMethod -Method Post -Uri "$base/owners" -ContentType "application/json" -Headers $h -Body (@{ accounts = $accounts } | ConvertTo-Json -Depth 4)
  Write-Host "Created: $($r.created -join ', ')"
} catch { Write-Host "`nFailed: $($_.ErrorDetails.Message)" }
