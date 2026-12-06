# =========================================================
# BERX Agent 1.5.5 → 1.6.0 шинэчлэл (BERX TOURNAMENT: BO1/BO3/BO5 цуврал, knife/тал солих, дараагийн map автоматаар, voice)
#   Commit-д pin хийсэн файлууд, SHA-256 шалгалт, `node --check`, module load, backup, rollback.
#   .env, server.cfg, CS2 сервер, plugin-ууд, өгөгдлийн сан ХӨНДӨХГҮЙ. Зөвхөн BERX Agent дахин асна.
#
# Ашиглах (PowerShell):
#   1) Шалгах (юу ч өөрчлөхгүй):   .\update-agent-1.6.0.ps1
#   2) Суулгах:                      .\update-agent-1.6.0.ps1 -Apply
#   3) Буцаах:                       .\update-agent-1.6.0.ps1 -Rollback "<backup хавтас>"
# Тоглолт явагдаагүй үед ажиллуулна (agent унтарсан хэдэн секундэд явагдаж буй тоглолт бичигдэхгүй).
# =========================================================
param(
  [switch]$Apply,
  [string]$Rollback,
  [string]$AgentDir = 'C:\BERX\Project\berx-cs2-crew-main\agent'
)
$ErrorActionPreference = 'Stop'
$Commit = 'db6f0e0c0f5c5e9f5fa1a7ae78c7f49f5f99cba1'
$Raw = "https://raw.githubusercontent.com/dolgoondok490-alt/berx-cs2-crew/$Commit/agent"
$Files = [ordered]@{
  'berx-agent.js'     = 'db3b732ce59c71ccafe27be358eaa08690d253e5ca9c9255e46edc62435dda94'
  'series-runner.js'  = '373b6ba0fe0aaaa5eae3b73661f1c657f6c2b07a0dd7d1709a0c278d3646e8c2'
}

function Say($m, $c = 'Gray') { Write-Host $m -ForegroundColor $c }
if (-not (Test-Path (Join-Path $AgentDir 'berx-agent.js'))) { throw "Agent хавтас олдсонгүй: $AgentDir" }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js олдсонгүй' }

function Stop-Agent {
  $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'berx-agent\.js' }
  if (-not $procs) { Say 'Agent ажиллахгүй байна.'; return }
  Say 'Agent-д аюулгүй зогсоох дохио (.berx-stop) өгч байна...' 'Yellow'
  New-Item -ItemType File -Force -Path (Join-Path $AgentDir '.berx-stop') | Out-Null
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 1
    if (-not (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'berx-agent\.js' })) { Say 'Agent зогслоо (CS2 сервер ажилласаар).' 'Green'; return }
  }
  throw 'Agent 30 секундэд зогссонгүй — Launcher-ээс зогсоогоод дахин ажиллуулна уу.'
}

# ---------- Rollback ----------
if ($Rollback) {
  if (-not (Test-Path $Rollback)) { throw "Backup олдсонгүй: $Rollback" }
  Stop-Agent
  foreach ($f in $Files.Keys) {
    $b = Join-Path $Rollback $f; $t = Join-Path $AgentDir $f
    if (Test-Path $b) { Copy-Item $b $t -Force; Say "  сэргээв: $f" }
    elseif (Test-Path $t) { Remove-Item $t -Force; Say "  хасав (өмнөх хувилбарт байгаагүй): $f" }
  }
  & node --check (Join-Path $AgentDir 'berx-agent.js'); if ($LASTEXITCODE -ne 0) { throw 'Сэргээсэн berx-agent.js syntax алдаатай' }
  Say "✓ Өмнөх хувилбар сэргээгдлээ. Launcher дээр START дарж Agent-ийг асаана." 'Green'
  exit 0
}

# ---------- Татах + шалгах (юу ч өөрчлөхгүй) ----------
$stage = Join-Path $env:TEMP ("berx-agent-1.6.0-" + (Get-Date -f yyyyMMdd-HHmmss))
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Say "Commit $Commit-аас татаж байна → $stage"
foreach ($f in $Files.Keys) {
  $dst = Join-Path $stage $f
  Invoke-WebRequest -UseBasicParsing -Uri "$Raw/$f" -OutFile $dst
  $h = (Get-FileHash $dst -Algorithm SHA256).Hash.ToLower()
  if ($h -ne $Files[$f]) { throw "SHA-256 таарахгүй: $f`n  хүлээгдсэн $($Files[$f])`n  авсан      $h" }
  Say "  ✓ $f  $h" 'Green'
}
# Өөрчлөгдөөгүй agent файлууд (1.5.1+) → staging-д хуулж хамт шалгана
if (-not (Select-String -Path (Join-Path $AgentDir 'berx-agent.js') -Pattern "const VERSION = '1\.(5\.5|6\.0)'" -Quiet)) { throw 'Одоогийн agent 1.5.5 биш — эхлээд update-agent-1.5.5.ps1-ийг ажиллуулна уу' }
foreach ($f in @('rcon.js', 'guard.js', 'match-history.js', 'match-recorder.js', 'status.js', 'access.js', 'skins-sync.js', 'arena-modes.js', 'workshop-maps.json')) {
  $s = Join-Path $AgentDir $f; if (-not (Test-Path $s)) { throw "$f олдсонгүй — эхлээд agent 1.5.5 суусан байх ёстой" }; Copy-Item $s (Join-Path $stage $f) -Force
}
foreach ($f in @('berx-agent.js', 'series-runner.js')) { & node --check (Join-Path $stage $f); if ($LASTEXITCODE -ne 0) { throw "Syntax алдаа: $f" } }
$sp = $stage.Replace('\','/')
& node -e "const r=require('$sp/series-runner.js'); if(typeof r.createSeriesRunner!=='function') process.exit(2); if(r.sideFor([{side:'knife'},{side:'swap'}],1,['T'])!=='team1_ct') process.exit(3); const a=require('$sp/arena-modes.js'); if(typeof a.aimMaxRounds!=='function') process.exit(4); console.log('modules ok')"
if ($LASTEXITCODE -ne 0) { throw 'Модуль ачаалагдсангүй' }
if (-not (Select-String -Path (Join-Path $stage 'berx-agent.js') -Pattern "const VERSION = '1\.6\.0'" -Quiet)) { throw 'Хувилбар 1.6.0 биш' }
Say '✓ Бүх файл баталгаажлаа (SHA-256 + syntax + module load).' 'Green'
if (-not $Apply) { Say "Суулгахын тулд (тоглолт явагдаагүй үед): .\update-agent-1.6.0.ps1 -Apply" 'Yellow'; exit 0 }

# ---------- Суулгах ----------
$backup = Join-Path $AgentDir ("backup-pre-1.6.0-" + (Get-Date -f yyyyMMdd-HHmmss))
New-Item -ItemType Directory -Force -Path $backup | Out-Null
foreach ($f in $Files.Keys) { $s = Join-Path $AgentDir $f; if (Test-Path $s) { Copy-Item $s (Join-Path $backup $f) -Force } }
Say "Backup: $backup" 'Cyan'
Stop-Agent
foreach ($f in $Files.Keys) { Copy-Item (Join-Path $stage $f) (Join-Path $AgentDir $f) -Force }
foreach ($f in $Files.Keys) {
  $h = (Get-FileHash (Join-Path $AgentDir $f) -Algorithm SHA256).Hash.ToLower()
  if ($h -ne $Files[$f]) { Say "SHA-256 буруу ($f) — буцааж байна" 'Red'; & $PSCommandPath -Rollback $backup -AgentDir $AgentDir; exit 1 }
}
& node --check (Join-Path $AgentDir 'berx-agent.js'); if ($LASTEXITCODE -ne 0) { & $PSCommandPath -Rollback $backup -AgentDir $AgentDir; exit 1 }
Say "✓ Agent 1.6.0 суулаа. Launcher дээр START дарж Agent-ийг асаана (лог: 'BERX Agent v1.6.0')." 'Green'
Say "Буцаах: .\update-agent-1.6.0.ps1 -Rollback `"$backup`"" 'Yellow'
