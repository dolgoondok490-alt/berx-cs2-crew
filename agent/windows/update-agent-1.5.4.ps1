# =========================================================
# BERX Agent 1.5.1–1.5.3 → 1.5.4 шинэчлэл (Ranked roster түгжээ + kick засвар + серверийн хандалт: whitelist / FACEIT cheat-ban)
#   Commit-д pin хийсэн файлууд, SHA-256 шалгалт, `node --check`, module load, backup, rollback.
#   .env, server.cfg, CS2 сервер, plugin-ууд, өгөгдлийн сан ХӨНДӨХГҮЙ. Зөвхөн BERX Agent дахин асна.
#
# Ашиглах (PowerShell):
#   1) Шалгах (юу ч өөрчлөхгүй):   .\update-agent-1.5.4.ps1
#   2) Суулгах:                      .\update-agent-1.5.4.ps1 -Apply
#   3) Буцаах:                       .\update-agent-1.5.4.ps1 -Rollback "<backup хавтас>"
# Тоглолт явагдаагүй үед ажиллуулна (agent унтарсан хэдэн секундэд явагдаж буй тоглолт бичигдэхгүй).
# =========================================================
param(
  [switch]$Apply,
  [string]$Rollback,
  [string]$AgentDir = 'C:\BERX\Project\berx-cs2-crew-main\agent'
)
$ErrorActionPreference = 'Stop'
$Commit = 'd7dc97ea6375286d6f4ac2d28d5a6c6a041c6eb1'
$Raw = "https://raw.githubusercontent.com/dolgoondok490-alt/berx-cs2-crew/$Commit/agent"
$Files = [ordered]@{
  'berx-agent.js'     = 'f8ef912e7254459ea51afca6c833af8dfa2308a8261c7fc723df3908ed4c2399'
  'match-recorder.js' = 'f80bede1f2301d75bb3dd0d9b0e98cf5e9920985aec5e2161b69207335716dcc'
  'status.js'         = '763959e477ee22b952018faceec62b4484bb3bbf02d4762589eb0b37aabc583a'
  'access.js'         = 'fe1bbc475c2ad65e00f72ad54ce621601489879f6ea2c98af82fcef873ddb27c'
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
$stage = Join-Path $env:TEMP ("berx-agent-1.5.4-" + (Get-Date -f yyyyMMdd-HHmmss))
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
foreach ($f in @('rcon.js', 'guard.js', 'match-history.js', 'arena-modes.js', 'skins-sync.js', 'workshop-maps.json')) {
  $s = Join-Path $AgentDir $f; if (-not (Test-Path $s)) { throw "$f олдсонгүй — эхлээд agent 1.5.1 суусан байх ёстой" }; Copy-Item $s (Join-Path $stage $f) -Force
}
foreach ($f in @('berx-agent.js', 'match-recorder.js', 'status.js', 'access.js')) { & node --check (Join-Path $stage $f); if ($LASTEXITCODE -ne 0) { throw "Syntax алдаа: $f" } }
$sp = $stage.Replace('\','/')
& node -e "const {MatchRecorder}=require('$sp/match-recorder.js'); require('$sp/match-history.js'); const st=require('$sp/status.js'); if(typeof st.findUserid!=='function') process.exit(3); if(typeof require('$sp/access.js').createAccess!=='function') process.exit(4); const r=new MatchRecorder({agentVersion:'1.5.2'}); if(typeof r.completeLock!=='function') process.exit(2); console.log('modules ok')"
if ($LASTEXITCODE -ne 0) { throw 'Модуль ачаалагдсангүй' }
if (-not (Select-String -Path (Join-Path $stage 'berx-agent.js') -Pattern "const VERSION = '1\.5\.4'" -Quiet)) { throw 'Хувилбар 1.5.4 биш' }
Say '✓ Бүх файл баталгаажлаа (SHA-256 + syntax + module load).' 'Green'
if (-not $Apply) { Say "Суулгахын тулд (тоглолт явагдаагүй үед): .\update-agent-1.5.4.ps1 -Apply" 'Yellow'; exit 0 }

# ---------- Суулгах ----------
$backup = Join-Path $AgentDir ("backup-pre-1.5.4-" + (Get-Date -f yyyyMMdd-HHmmss))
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
Say "✓ Agent 1.5.4 суулаа. Launcher дээр START дарж Agent-ийг асаана (лог: 'BERX Agent v1.5.4')." 'Green'
Say "Буцаах: .\update-agent-1.5.4.ps1 -Rollback `"$backup`"" 'Yellow'
