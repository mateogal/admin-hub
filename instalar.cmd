<# :
@echo off
rem Instalador de Admin Hub para Windows: doble clic. Funciona suelto o dentro del proyecto, y se puede repetir sin perder datos.
chcp 65001 >nul
set "ADMINHUB_INSTALADOR=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create([IO.File]::ReadAllText($env:ADMINHUB_INSTALADOR, [Text.Encoding]::UTF8)))"
set "RESULTADO=%ERRORLEVEL%"
if not defined ADMINHUB_SI pause
exit /b %RESULTADO%
#>
# Variables opcionales: ADMINHUB_DIR (carpeta), ADMINHUB_REPO (origen), ADMINHUB_SI=1 (no pregunta), ADMINHUB_PRUEBA=1 (no toca el usuario de Windows).
$ErrorActionPreference = 'Stop'
$repo = if ($env:ADMINHUB_REPO) { $env:ADMINHUB_REPO } else { 'https://github.com/mateogal/admin-hub.git' }
$proyecto = if ($env:COMPOSE_PROJECT_NAME) { $env:COMPOSE_PROJECT_NAME } else { 'admin-hub' }

function Step($t) { Write-Host "`n> $t" -ForegroundColor Cyan }
function Good($t) { Write-Host "  OK  $t" -ForegroundColor Green }
function Note($t) { Write-Host "  $t" -ForegroundColor Yellow }
function Stop-Install($t) { Write-Host "`n$t`n" -ForegroundColor Red; exit 1 }
function Confirm-Step($t) { if ($env:ADMINHUB_SI) { return $true }; (Read-Host "  $t [S/n]") -notmatch '^\s*[nN]' }
function Test-Command($n) { [bool](Get-Command $n -ErrorAction SilentlyContinue) }
# En PowerShell 5.1, la salida de error de un programa cuenta como excepción si no se baja la exigencia.
function Read-Native([string]$exe, [string[]]$a) { $ErrorActionPreference = 'Continue'; $r = & $exe @a 2>$null; if ($LASTEXITCODE -eq 0) { "$r".Trim() } }
# La versión publicada más nueva (etiquetas vX.Y.Z). Lo que está en el repositorio sin publicar no se instala.
function Get-Published([string]$refs) {
  (Read-Native git @('-C', $destino, 'for-each-ref', '--sort=-version:refname', '--format=%(refname:lstrip=2)', $refs)) -split '\s+' | Where-Object { $_ -match '^v\d+\.\d+\.\d+$' } | Select-Object -First 1
}
function Update-Path { $env:Path = (@('Machine', 'User') | ForEach-Object { [Environment]::GetEnvironmentVariable('Path', $_) }) -join ';' }
function Test-Port([int]$n) {
  $l = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback), $n
  $l.ExclusiveAddressUse = $true
  try { $l.Start(); $true } catch { $false } finally { $l.Stop() }
}

try {
  Write-Host "`nInstalador de Admin Hub"

  Step 'Revisando el equipo'
  if ([Environment]::OSVersion.Version.Build -lt 19045) { Stop-Install 'Necesitás Windows 10 22H2 o Windows 11.' }
  if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { Stop-Install 'Admin Hub necesita un procesador x86-64.' }
  $destino = if ($env:ADMINHUB_DIR) { $env:ADMINHUB_DIR } else { Join-Path $env:USERPROFILE 'AdminHub' }
  $aca = Split-Path $env:ADMINHUB_INSTALADOR
  if (-not $env:ADMINHUB_DIR -and (Test-Path "$aca\docker-compose.yml") -and (Test-Path "$aca\hub\Dockerfile")) { $destino = $aca }
  $libre = [math]::Floor((New-Object IO.DriveInfo ([IO.Path]::GetPathRoot([IO.Path]::GetFullPath($destino)))).AvailableFreeSpace / 1GB)
  if ($libre -lt 6) { Stop-Install "Hay $libre GB libres y hacen falta unos 6." }
  Good "Windows compatible, $libre GB libres"

  $faltan = @()
  if (-not (Test-Command git)) { $faltan += , @('Git', 'Git.Git') }
  if (-not (Test-Command docker)) { $faltan += , @('Docker Desktop', 'Docker.DockerDesktop') }
  if ($faltan) {
    Step 'Programas que faltan'
    $faltan | ForEach-Object { Write-Host "  - $($_[0])" }
    if ($faltan | Where-Object { $_[0] -like 'Docker*' }) {
      $pc = Get-CimInstance Win32_ComputerSystem; $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
      if (-not $pc.HypervisorPresent -and -not $cpu.VirtualizationFirmwareEnabled) { Stop-Install 'La virtualización está desactivada. Activala en el BIOS o UEFI (Intel VT-x o AMD-V) y volvé a ejecutar esto.' }
      Note 'Docker Desktop es gratis para uso personal y empresas chicas; las grandes necesitan licencia: https://www.docker.com/pricing'
    }
    if (-not (Test-Command winget)) { Stop-Install 'Falta winget para instalarlos. Actualizá "Instalador de aplicación" desde Microsoft Store, o instalalos a mano, y volvé a ejecutar esto.' }
    if (-not (Confirm-Step '¿Los instalo y acepto sus licencias en tu nombre? Windows puede pedir permiso de administrador')) { Stop-Install 'Instalación cancelada.' }
    foreach ($f in $faltan) {
      Write-Host "  Instalando $($f[0])..."
      & winget install --id $f[1] --exact --source winget --accept-package-agreements --accept-source-agreements
      if ($LASTEXITCODE -ne 0) { Stop-Install "No se pudo instalar $($f[0]). Instalalo a mano y volvé a ejecutar esto." }
    }
    Update-Path
    foreach ($c in 'git', 'docker') { if (-not (Test-Command $c)) { Stop-Install 'Listo lo principal. Reiniciá Windows y volvé a ejecutar este instalador para terminar.' } }
  }
  Good 'Git y Docker instalados'

  Step 'Revisando Docker'
  $motor = Read-Native docker @('info', '--format', '{{.OSType}}')
  if (-not $motor) {
    $app = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (Test-Path $app) { Start-Process $app }
    Write-Host '  Esperando a Docker Desktop. Si muestra sus condiciones o pide actualizar WSL, aceptalo en su ventana.'
    for ($i = 0; $i -lt 100 -and -not $motor; $i++) { Start-Sleep 3; $motor = Read-Native docker @('info', '--format', '{{.OSType}}') }
    if (-not $motor) { Stop-Install "Docker no arrancó. Si lo acabás de instalar, reiniciá Windows. Si no, abrí Docker Desktop y mirá qué dice.`nDespués volvé a ejecutar este instalador: sigue donde quedó." }
  }
  if ($motor -ne 'linux') { Stop-Install 'Docker usa contenedores de Windows. Clic derecho en su ícono, "Switch to Linux containers", y volvé a ejecutar esto.' }
  if (-not (Read-Native docker @('compose', 'version', '--short'))) { Stop-Install 'Falta Docker Compose v2. Actualizá Docker Desktop.' }
  Good 'Docker en marcha'

  Step 'Descargando Admin Hub'
  # Un segundo Hub en el mismo PC usaría los mismos contenedores que el primero.
  $id = Read-Native docker @('ps', '-aq', '--filter', "label=com.docker.compose.project=$proyecto", '--filter', 'label=com.docker.compose.service=hub')
  if ($id) {
    $previo = Read-Native docker @('inspect', '-f', '{{index .Config.Labels \"com.docker.compose.project.working_dir\"}}', ($id -split '\s+')[0])
    if ($previo -and (Test-Path "$previo\docker-compose.yml") -and [IO.Path]::GetFullPath($previo) -ne [IO.Path]::GetFullPath($destino)) { Note "Ya estaba instalado en $previo. Sigo con esa copia."; $destino = $previo }
  }
  if (Test-Path "$destino\docker-compose.yml") {
    if (Test-Path "$destino\.git") {
      & git -C $destino fetch -q --no-tags --prune origin '+refs/tags/v*:refs/versiones/v*'
      $version = if ($LASTEXITCODE -eq 0) { Get-Published 'refs/versiones' }
      if ($version) { & git -C $destino merge -q --ff-only "refs/versiones/$version^0" }
      if (-not $version -or $LASTEXITCODE -ne 0) { Note 'No se pudo traer la última versión. Sigo con la que está.' }
    } else { Note 'Esta copia no viene de Git: funciona, pero no va a poder actualizarse desde la web.' }
  } else {
    if ((Test-Path $destino) -and (Get-ChildItem $destino -Force | Select-Object -First 1)) { Stop-Install "La carpeta $destino ya existe y tiene otras cosas. Movela o borrala, y volvé a ejecutar esto." }
    Write-Host '  Si GitHub pide que inicies sesión, usá una cuenta con acceso al proyecto.'
    & git clone $repo $destino
    if ($LASTEXITCODE -ne 0) { Stop-Install 'No se pudo descargar. El proyecto puede ser privado: pedile acceso en GitHub a quien te pasó este archivo.' }
    $version = Get-Published 'refs/tags'
    if ($version) { & git -C $destino reset -q --hard "refs/tags/$version^0" }
  }
  Good $destino

  Step 'Configurando'
  # Solo se agrega lo que falta: lo que ya eligió la persona se respeta.
  $archivo = Join-Path $destino '.env'
  $lineas = if (Test-Path $archivo) { [IO.File]::ReadAllLines($archivo) } else { @() }
  $valor = { param($k) ($lineas | Where-Object { $_ -match "^\s*$k\s*=" } | Select-Object -Last 1) -replace '^[^=]*=\s*' -replace '\s+$' }
  $puerto = & $valor 'HUB_PORT'; $nativos = & $valor 'NATIVE_PORTS'
  $nuevas = @()
  if (-not $id) {
    if (-not $puerto) {
      $puerto = 8420..8429 | Where-Object { Test-Port $_ } | Select-Object -First 1
      if (-not $puerto) { Stop-Install 'Los puertos 8420 a 8429 están ocupados. Elegí otro con HUB_PORT en el archivo .env.' }
      if ($puerto -ne 8420) { Note "El puerto 8420 está ocupado: uso el $puerto."; $nuevas += "HUB_PORT=$puerto" }
    }
    if (-not $nativos) {
      $desde = 8430, 8530, 8630, 8730 | Where-Object { $d = $_; -not (0..19 | Where-Object { -not (Test-Port ($d + $_)) }) } | Select-Object -First 1
      if (-not $desde) { Stop-Install 'No encontré 20 puertos libres seguidos. Elegilos con NATIVE_PORTS en el archivo .env.' }
      if ($desde -ne 8430) { $nuevas += "NATIVE_PORTS=$desde-$($desde + 19)" }
    }
    if ($nuevas) {
      # Si la última línea no termina en salto, lo nuevo quedaría pegado a ella.
      [IO.File]::WriteAllText($archivo, ((@($lineas) + $nuevas) -join "`n") + "`n")
    }
  }
  if (-not $puerto) { $puerto = 8420 }
  $url = "http://localhost:$puerto"
  Good $url

  Step 'Preparando y levantando el Hub (la primera vez tarda varios minutos)'
  Push-Location $destino
  try { & docker compose up -d --build --wait } finally { Pop-Location }
  if ($LASTEXITCODE -ne 0) { Stop-Install "No se pudo levantar. El motivo está arriba. Si dice `"429`" o `"rate limit`", Docker Hub limitó las descargas: probá en una hora." }
  Good 'El Hub está en marcha'

  if (-not $env:ADMINHUB_PRUEBA) {
    Step 'Instalando el asistente y el acceso directo'
    & (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -NoProfile -ExecutionPolicy Bypass -File "$destino\asistente\instalar.ps1"
    if ($LASTEXITCODE -ne 0) { Note 'El asistente no se pudo instalar: no vas a poder abrir programas ni documentos del PC. Mirá el README.' }
    foreach ($d in 'Desktop', 'Programs') { [IO.File]::WriteAllText((Join-Path ([Environment]::GetFolderPath($d)) 'Admin Hub.url'), "[InternetShortcut]`r`nURL=$url`r`n") }
    Start-Process $url
  }
  Write-Host "`nListo. Admin Hub está en $url" -ForegroundColor Green
  Write-Host 'Al abrirlo, creá tu contraseña maestra. Tus clientes y claves quedan solo en este PC.'
  Write-Host 'Para que arranque con Windows: Docker Desktop, Settings, "Start Docker Desktop when you sign in".'
} catch { Stop-Install "Algo falló: $($_.Exception.Message)" }
exit 0
