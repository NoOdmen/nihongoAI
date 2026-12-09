[CmdletBinding()]
param([ValidateRange(1,65535)][int]$Port=8787,[switch]$CheckOnly)
$ErrorActionPreference='Stop'
$projectRoot=[System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$serverPath=[System.IO.Path]::GetFullPath((Join-Path $projectRoot 'server/main.mjs'))
$nodeCommand=Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if(-not $nodeCommand) { Write-Error 'Node.js не найден. Нужен Node.js 24 или новее.'; exit 1 }
$nodePath=$nodeCommand.Source
try {
  $versionOutput=& $nodePath --version
  if($LASTEXITCODE -ne 0 -or $versionOutput -notmatch '^v(\d+)\.') {throw 'version'}
  if([int]$Matches[1] -lt 24) {throw 'version'}
} catch {Write-Error 'Нужен работающий Node.js версии 24 или новее.';exit 1}
Push-Location $projectRoot
try {
  $dependencyCheck=@'
const fs = require('node:fs');
try {
  const lock=JSON.parse(fs.readFileSync('package-lock.json','utf8'));
  for(const [path,meta] of Object.entries(lock.packages || {})) {
    if(!path.startsWith('node_modules/')) continue;
    const installed=JSON.parse(fs.readFileSync(path+'/package.json','utf8'));
    if(installed.version!==meta.version) throw Error('version');
  }
  require.resolve('ts-fsrs');
} catch { process.exit(1); }
'@
  & $nodePath -e $dependencyCheck
  if($LASTEXITCODE -ne 0) {Write-Error 'Локальные зависимости отсутствуют или не совпадают с package-lock.json. Установите зависимости в этой папке и повторите запуск.';exit 1}
  $listener=[System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Parse('127.0.0.1'),$Port)
  $occupied=$false
  try {$listener.Start()} catch [System.Net.Sockets.SocketException] {$occupied=$true} finally {$listener.Stop()}
  if($occupied) {
    $isProject=$false
    try {
      $connections=@(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Where-Object {$_.LocalAddress -in @('127.0.0.1','0.0.0.0')})
      $hash=[System.Security.Cryptography.SHA256]::Create()
      try {$fingerprint=([System.BitConverter]::ToString($hash.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($serverPath.ToLowerInvariant())))).Replace('-','').ToLowerInvariant()} finally {$hash.Dispose()}
      foreach($connection in $connections) {
        $processInfo=Get-CimInstance Win32_Process -Filter "ProcessId = $($connection.OwningProcess)" -ErrorAction Stop
        $pattern='(?i)(?:^|[\s"''])'+[regex]::Escape($serverPath)+'(?:$|[\s"''])'
        $relativePattern='(?i)(?:^|[\s"''])server[\\/]main\.mjs(?:$|[\s"''])'
        if($processInfo.Name -ieq 'node.exe' -and ($processInfo.CommandLine -match $pattern -or $processInfo.CommandLine -match $relativePattern)) {
          $health=Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/v1/health" -TimeoutSec 3 -ErrorAction Stop
          $identity=($processInfo.CommandLine -match $pattern) -or ($health.processId -eq $connection.OwningProcess -and $health.projectFingerprint -ceq $fingerprint)
          if($identity -and $health.status -eq 'ok' -and $health.cloudAI -eq $false -and $health.version -eq '0.1.0') {$isProject=$true;break}
        }
      }
    } catch {$isProject=$false}
    if($isProject) {Write-Output "Nihongo AI уже запущен: http://127.0.0.1:$Port";exit 0}
    Write-Error "Порт $Port занят неизвестным процессом. Выберите другой порт с параметром -Port; процессы не изменялись.";exit 1
  }
  Write-Output 'Проверены Node.js, зависимости и локальный порт.'
  & $nodePath (Join-Path $projectRoot 'scripts/build.mjs')
  if($LASTEXITCODE -ne 0) {Write-Error 'Не удалось собрать веб-интерфейс.';exit 1}
  if($CheckOnly) {Write-Output 'Проверка запуска завершена.';exit 0}
  Write-Output "Запуск только на http://127.0.0.1:$Port. Для остановки нажмите Ctrl+C."
  $previousPort=$env:PORT
  try {$env:PORT=[string]$Port;& $nodePath $serverPath;exit $LASTEXITCODE}
  finally {$env:PORT=$previousPort}
} finally {Pop-Location}
