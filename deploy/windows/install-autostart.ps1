# Makes the system start by itself when you sign in to Windows on the shop PC (and restart if it stops). Run once:
#   powershell -ExecutionPolicy Bypass -File deploy\windows\install-autostart.ps1
$start = (Resolve-Path (Join-Path $PSScriptRoot "start.ps1")).Path
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$start`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -RestartCount 99 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName "CIPL Outlet" -Action $action -Trigger $trigger -Settings $settings -Description "Shop system, web gateway and tunnel" -Force | Out-Null
Write-Host "Done. It will start at your next sign-in. To start it now: Start-ScheduledTask -TaskName 'CIPL Outlet'"
