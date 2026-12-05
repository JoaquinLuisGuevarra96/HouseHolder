$ErrorActionPreference = "Stop"
$env:APP_ORIGIN = "https://householder-kjkgic.freebuff.site"
$env:BACKUP_TOKEN = (Get-Content -Raw "C:\Users\joaqu\Repos\HouseHolder\data\backup-token").Trim()
Set-Location "C:\Users\joaqu\Repos\HouseHolder"
& "C:\Users\joaqu\.bun\bin\bun.exe" run scripts/backup.ts