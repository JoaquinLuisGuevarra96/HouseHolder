$ErrorActionPreference = "Stop"
$env:APP_ORIGIN = "https://householder-kjkgic.freebuff.site"
$env:BACKUP_TOKEN = (Get-Content -Raw "C:\Users\joaqu\Repos\HouseHolder\data\backup-token").Trim()
Set-Location "C:\Users\joaqu\Repos\HouseHolder"
$log = "C:\Users\joaqu\Repos\HouseHolder\data\backup-task.log"
"=== $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" | Out-File -FilePath $log -Append -Encoding utf8
& "C:\Users\joaqu\.bun\bin\bun.exe" run scripts/backup.ts 2>&1 | Out-File -FilePath $log -Append -Encoding utf8