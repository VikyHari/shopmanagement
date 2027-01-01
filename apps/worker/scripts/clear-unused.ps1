# Clears the trial stock of ingredients that are NOT used by any dish on the menu, on the LIVE site, and takes those
# ingredients off the stock lists. Everything about ingredients your menu uses is kept. It first shows the list and
# changes nothing until you type CLEAR UNUSED. There is NO undo.
# You are asked for the setup token (the one you set with: npx wrangler secret put SETUP_TOKEN). It is not saved.
param([string]$Site = "https://cipl-outlet.vikyhari321.workers.dev")
$sec = Read-Host "Setup token" -AsSecureString
$tok = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto([System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
function Send-Clear($word) {
  Invoke-RestMethod -Method Post -Uri "$($Site.TrimEnd('/'))/api/_setup/clear" -Headers @{ "x-setup-token" = $tok; "x-requested-with" = "cipl" } -ContentType "application/json" -Body "{""confirm"":""$word""}"
}
try { $r = Send-Clear "LIST UNUSED" } catch { Write-Host "Stopped: $($_.ErrorDetails.Message)" -ForegroundColor Red; exit 1 }
if (-not $r.items.Count) { Write-Host "Nothing to clear. Every listed ingredient is used by your menu." -ForegroundColor Green; exit 0 }
Write-Host "`nNot used by any dish ($($r.items.Count)):" -ForegroundColor Yellow
$r.items | ForEach-Object { Write-Host ("  {0}{1}" -f $_.name, $(if ($_.inStock) { "   (has stock)" } else { "" })) }
Write-Host "`n$($r.stockRecords) stock records of these items will be erased. This cannot be undone." -ForegroundColor Yellow
if ((Read-Host "Type CLEAR UNUSED to continue") -cne "CLEAR UNUSED") { Write-Host "Stopped. Nothing was changed."; exit }
try { $d = Send-Clear "CLEAR UNUSED" } catch { Write-Host "Failed, nothing was cleared: $($_.ErrorDetails.Message)" -ForegroundColor Red; exit 1 }
Write-Host "Done. $($d.items.Count) ingredients cleared from the stock lists." -ForegroundColor Green
