# Clears the trial records on the LIVE site: purchases, deliveries, invoices, supplier payments, stock, bills, orders,
# cash registers, expenses and the day's checks. KEEPS every login and password, the menu, recipes, prices, suppliers,
# ingredients, tables, QR codes and settings, and the audit log. There is NO undo.
# You are asked for the setup token (the one you set with: npx wrangler secret put SETUP_TOKEN). It is not saved.
param([string]$Site = "https://cipl-outlet.vikyhari321.workers.dev")
Write-Host "`nThis clears the purchasing, stock, billing, order and cash records on $Site. It cannot be undone." -ForegroundColor Yellow
Write-Host "Logins, menu and settings stay."
if ((Read-Host "Type CLEAR RECORDS to continue") -cne "CLEAR RECORDS") { Write-Host "Stopped. Nothing was changed."; exit }
$sec = Read-Host "Setup token" -AsSecureString
$tok = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto([System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
try {
  $r = Invoke-RestMethod -Method Post -Uri "$($Site.TrimEnd('/'))/api/_setup/clear" -Headers @{ "x-setup-token" = $tok; "x-requested-with" = "cipl" } -ContentType "application/json" -Body '{"confirm":"CLEAR RECORDS"}'
  Write-Host "`nDone. Records removed:" -ForegroundColor Green
  $r.removed.PSObject.Properties | ForEach-Object { Write-Host ("  {0}: {1}" -f $_.Name, $_.Value) }
} catch { Write-Host "`nFailed, nothing was cleared: $($_.ErrorDetails.Message)" -ForegroundColor Red }
