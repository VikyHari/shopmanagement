# Loads the Moon :11 Cafe menu (suppliers, ingredients, dishes, recipes, prices, GST) onto the LIVE site.
# It can be run again safely and never deletes anything. Until the first bill is made it also applies changed prices and
# recipes from the file and takes dishes that are no longer in it off the menu, and unused ingredients with no stock off the stock lists; after that it only adds what is missing.
# You are asked for the setup token (the one you set with: npx wrangler secret put SETUP_TOKEN). It is not saved.
param(
  [string]$Site = "https://cipl-outlet.vikyhari321.workers.dev",
  [string]$MenuFile = (Join-Path $PSScriptRoot "..\..\..\private\catalog.json")
)
if (-not (Test-Path $MenuFile)) { Write-Host "Menu file not found: $MenuFile" -ForegroundColor Red; exit 1 }
$sec = Read-Host "Setup token" -AsSecureString
$tok = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto([System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
$body = Get-Content $MenuFile -Raw -Encoding UTF8
$total = @{ suppliers = 0; ingredients = 0; dishes = 0; recipes = 0; updated = 0; removed = 0; retired = 0 }
for ($i = 1; $i -le 40; $i++) {
  try {
    $r = Invoke-RestMethod -Method Post -Uri "$Site/api/_setup/catalog" -Headers @{ "x-setup-token" = $tok; "x-requested-with" = "cipl" } -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($body))
  } catch { Write-Host "Stopped: $($_.ErrorDetails.Message)" -ForegroundColor Red; exit 1 }
  foreach ($k in $total.Keys.Clone()) { $total[$k] += $r.added.$k }
  Write-Host ("Round {0}: added {1} suppliers, {2} ingredients, {3} dishes; updated {4}, taken off {5} dishes and {6} unused ingredients so far" -f $i, $total.suppliers, $total.ingredients, $total.dishes, $total.updated, $total.removed, $total.retired)
  if ($r.complete) { Write-Host "Done. The menu is on the live site." -ForegroundColor Green; exit 0 }
}
Write-Host "Not finished after 40 rounds. Run the script again." -ForegroundColor Yellow
