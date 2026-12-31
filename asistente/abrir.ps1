# Asistente de Admin Hub para Windows. Lo invoca el navegador con adminhub://abrir/<pase>.
# Canjea el pase en el Hub local y abre el programa. Nunca recibe contraseñas.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$Enlace,
  [switch]$Simular
)
$ErrorActionPreference = 'Stop'

function Show-Problem([string]$Texto) {
  if ($Simular) { Write-Output "PROBLEMA $Texto"; exit 1 }
  Add-Type -AssemblyName System.Windows.Forms
  [void][System.Windows.Forms.MessageBox]::Show($Texto, 'Admin Hub', 'OK', 'Warning')
  exit 1
}
function Open-Program([string]$Programa, [string]$Argumentos) {
  if ($Simular) { Write-Output "ABRIR $Programa $Argumentos"; return }
  if ($Argumentos) { Start-Process -FilePath $Programa -ArgumentList $Argumentos } else { Start-Process -FilePath $Programa }
}
function Find-Program([string[]]$Opciones) {
  foreach ($o in $Opciones) {
    if (-not $o) { continue }
    $c = Get-Command $o -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Source }
  }
}

# Ruta completa de un documento. Una carpeta sin disco es relativa a DOCS_DIR (versiones anteriores).
function Resolve-Doc([string]$Raiz, [string]$Ruta) {
  $r = $Raiz -replace '/', '\'
  if ($r -notmatch '^([A-Za-z]:\\|\\\\)') {
    $base = if ($config.DOCS_ORIGINAL) { $config.DOCS_ORIGINAL } else { $config.DOCS_DIR }
    $base = $base -replace '/', '\'
    if ($base -notmatch '^([A-Za-z]:\\|\\\\)') { $base = Join-Path $proyecto $base }
    $r = "$base\$r"
  }
  $r = [System.IO.Path]::GetFullPath($r)
  if ($r.Length -gt 3) { $r = $r.TrimEnd('\') }
  if (-not $Ruta) { return $r }
  $f = [System.IO.Path]::GetFullPath($r.TrimEnd('\') + '\' + ($Ruta -replace '/', '\'))
  if (-not $f.StartsWith($r.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'fuera' }
  $f
}

function New-HubRequest([string]$Camino, [string]$Clave) {
  $p = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$($config.HUB_PORT)/api/assistant/$Camino")
  $p.Method = 'POST'; $p.Proxy = $null; $p.Timeout = 40000; $p.ReadWriteTimeout = 60000
  $p.ContentType = 'application/octet-stream'; $p.ServicePoint.Expect100Continue = $false
  $p.Headers.Add('X-AdminHub-Asistente', $Clave)
  $p
}

function Get-Places {
  $sb = New-Object System.Text.StringBuilder
  foreach ($e in @(@('Escritorio', 'Desktop'), @('Documentos', 'MyDocuments'))) {
    $p = [Environment]::GetFolderPath($e[1]); if ($p) { [void]$sb.Append("$($e[0])`t$p`n") }
  }
  foreach ($u in [System.IO.DriveInfo]::GetDrives()) {
    # A las unidades de red no se les pregunta el nombre: si están desconectadas, tardan mucho.
    $detalle = if ($u.DriveType -eq 'Network') { (Get-ItemProperty "HKCU:\Network\$($u.Name[0])" -ErrorAction SilentlyContinue).RemotePath }
      elseif ($u.DriveType -eq 'CDRom') { continue } else { try { $u.VolumeLabel } catch { '' } }
    [void]$sb.Append("Disco $($u.Name.TrimEnd('\'))$(if ($detalle) { " ($detalle)" })`t$($u.Name)`n")
  }
  $sb.ToString()
}
function Get-Listing([string]$Dir) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append("r`t$Dir`n")
  $epoca = New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc)
  foreach ($i in (New-Object System.IO.DirectoryInfo $Dir).EnumerateFileSystemInfos()) {
    if ($i.Attributes -band [System.IO.FileAttributes]::Hidden) { continue }
    $seg = [long]($i.LastWriteTimeUtc - $epoca).TotalSeconds
    if ($i -is [System.IO.DirectoryInfo]) { [void]$sb.Append("d`t0`t$seg`t$($i.Name)`n") } else { [void]$sb.Append("f`t$($i.Length)`t$seg`t$($i.Name)`n") }
  }
  $sb.ToString()
}
function Get-Tree([string]$Dir) {
  $sb = New-Object System.Text.StringBuilder
  $cola = New-Object 'System.Collections.Generic.Queue[object]'
  $cola.Enqueue(@($Dir, '', 0)); $n = 0
  $reloj = [Diagnostics.Stopwatch]::StartNew()
  [void][System.IO.Directory]::GetLastWriteTime($Dir)
  if (-not [System.IO.Directory]::Exists($Dir)) { throw (New-Object System.IO.DirectoryNotFoundException) }
  while ($cola.Count) {
    $actual = $cola.Dequeue()
    if ($reloj.Elapsed.TotalSeconds -gt 12 -or $n -gt 100000) { [void]$sb.Append("!`n"); break }
    try {
      foreach ($i in (New-Object System.IO.DirectoryInfo $actual[0]).EnumerateFileSystemInfos()) {
        if ($i.Attributes -band [System.IO.FileAttributes]::Hidden) { continue }
        $rel = $actual[1] + $i.Name; $n++
        if ($i.Attributes -band [System.IO.FileAttributes]::Directory) {
          [void]$sb.Append("d`t0`t0`t$rel`n")
          if ($actual[2] -lt 15) { $cola.Enqueue(@($i.FullName, "$rel/", ($actual[2] + 1))) }
        } else { [void]$sb.Append("f`t0`t0`t$rel`n") }
      }
    } catch { }   # carpeta sin permiso: se omite y se sigue con el resto
  }
  $sb.ToString()
}

# Copia de seguridad del Hub: un archivo cifrado por día. Solo escribe y borra archivos con ese nombre, y deja los últimos 30.
function Save-Copy([string]$Dir, [string]$Nombre, [string]$Contenido) {
  if ($Nombre -cnotmatch '^adminhub-[0-9a-f]{8}$' -or -not $Contenido.StartsWith('{"version":')) { throw 'copia no válida' }
  if (-not [System.IO.Directory]::Exists($Dir)) { throw (New-Object System.IO.DirectoryNotFoundException) }
  $destino = [System.IO.Path]::Combine($Dir, "$Nombre-$(Get-Date -Format 'yyyy-MM-dd').json")
  try {
    [System.IO.File]::WriteAllText("$destino.tmp", $Contenido)
    [System.IO.File]::Copy("$destino.tmp", $destino, $true)
  } finally { if ([System.IO.File]::Exists("$destino.tmp")) { [System.IO.File]::Delete("$destino.tmp") } }
  $copias = @([System.IO.Directory]::GetFiles($Dir, "$Nombre-*.json") | Where-Object { $_ -match '-\d{4}-\d\d-\d\d\.json$' } | Sort-Object -Descending)
  $copias | Select-Object -Skip 30 | ForEach-Object { [System.IO.File]::Delete($_) }
  'ok'
}

# Actualización del Hub. Usa la sesión de Git del usuario, sin preguntar nada, y solo avanza: nunca vuelve a una versión anterior.
# Cuentan las versiones publicadas, que son las etiquetas vX.Y.Z del remoto, y no lo último de la rama. Se copian en refs/versiones,
# aparte de las etiquetas locales: así, una que se retiró deja de ofrecerse.
$script:anterior = ''
function Invoke-Tool([string]$Programa, [string[]]$Argumentos) {
  $ErrorActionPreference = 'Continue'   # los avisos por stderr no son errores
  Push-Location -LiteralPath $proyecto
  try { $o = @(& $Programa @Argumentos 2>&1 | ForEach-Object { "$_" }); $script:codigo = $LASTEXITCODE; $o -join "`n" } finally { Pop-Location }
}
function Invoke-Git([string[]]$Argumentos) {
  Invoke-Tool $git (@('-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=30') + $Argumentos)
}
function Initialize-Update {
  try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
  $script:git = Find-Program @('git.exe', 'C:\Program Files\Git\cmd\git.exe')
  $script:docker = Find-Program @('docker.exe', 'C:\Program Files\Docker\Docker\resources\bin\docker.exe')
  $script:imagen = "$(if ($config.HUB_PREFIX) { $config.HUB_PREFIX } else { 'adminhub' })/hub"
  $env:GIT_TERMINAL_PROMPT = '0'; $env:GCM_INTERACTIVE = 'never'
  if ($git -and -not $env:GIT_SSH_COMMAND) {
    $ssh = Invoke-Git @('config', 'core.sshCommand')
    $env:GIT_SSH_COMMAND = if ($ssh) { $ssh } else { 'ssh -oBatchMode=yes' }
  }
}
# La más nueva de las publicadas. Con --merged=HEAD, de las que esta copia ya incluye.
function Find-Published([string[]]$Filtro) {
  $todas = Invoke-Git (@('for-each-ref', '--sort=-version:refname', '--format=%(refname:lstrip=2)') + $Filtro + @('refs/versiones'))
  $todas -split "`n" | Where-Object { $_ -match '^v\d+\.\d+\.\d+$' } | Select-Object -First 1
}
# Qué versión es esta copia: 1.2.0, o 1.2.0+3 si además tiene 3 cambios sin publicar.
function Get-Label {
  $v = Find-Published @('--merged=HEAD')
  if (-not $v) { return Invoke-Git @('log', '-1', '--format=%h') }
  $n = Invoke-Git @('rev-list', '--count', "refs/versiones/$v..HEAD")
  $v.Substring(1) + $(if ($n -ne '0') { "+$n" })
}
function Get-Current { "v`t$(Get-Label)`t$(Invoke-Git @('log', '-1', '--format=%ct'))" }
function Get-Version {
  if (-not $git) { return "x`tsin-git" }
  $rama = Invoke-Git @('rev-parse', '--abbrev-ref', 'HEAD'); if ($codigo) { return "x`tsin-repo" }
  $remoto = Invoke-Git @('config', "branch.$rama.remote"); if ($codigo) { return "$(Get-Current)`nx`tsin-remoto" }
  [void](Invoke-Git @('fetch', '-q', '--no-tags', '--prune', $remoto, '+refs/tags/v*:refs/versiones/v*')); if ($codigo) { return "$(Get-Current)`nx`tsin-acceso" }
  $v = Find-Published @(); if (-not $v) { return Get-Current }
  "$(Get-Current)`nn`t$($v.Substring(1))`n$(Invoke-Git @('log', '-n', '50', '--format=c%x09%h%x09%ct%x09%s', "HEAD..refs/versiones/$v"))"
}
function Update-Code {
  $antes = Invoke-Git @('rev-parse', 'HEAD')
  [void](Invoke-Git @('merge', '-q', '--ff-only', "refs/versiones/$(Find-Published @())^0")); if ($codigo) { return "x`tno-avanza" }
  $script:anterior = $antes
  Get-Current
}
# --keep conserva los cambios locales y se detiene si los pisaría.
function Undo-Code { if ($anterior) { [void](Invoke-Git @('reset', '-q', '--keep', $anterior)); $script:anterior = '' } }
function Build-Hub([string]$Renovar) {
  $id = Invoke-Tool $docker @('compose', 'ps', '-q', 'hub')
  $actual = Invoke-Tool $docker @('inspect', '-f', '{{.Image}}', $id)
  [void](Invoke-Tool $docker @('tag', $actual, "${imagen}:anterior"))
  $o = Invoke-Tool $docker (@('compose', 'build') + $(if ($Renovar) { @('--pull', '--no-cache') }) + @('hub'))
  if (-not $codigo) { return 'ok' }
  Undo-Code
  [void](Invoke-Tool $docker @('tag', "${imagen}:anterior", "${imagen}:latest"))
  [void](Invoke-Tool $docker @('rmi', "${imagen}:anterior"))
  "x`t" + ((($o -split "`n") | Select-Object -Last 12) -join "`n")
}
function Restart-Hub([string]$Id) {
  $subir = @('compose', 'up', '-d', '--no-build', '--wait', '--wait-timeout', '90')
  $env:HUB_VERSION = Get-Label; $env:HUB_UPDATE = "${Id}:ok"
  [void](Invoke-Tool $docker $subir)
  if ($codigo) {
    Undo-Code
    $env:HUB_VERSION = Get-Label; $env:HUB_UPDATE = "${Id}:error"
    [void](Invoke-Tool $docker @('tag', "${imagen}:anterior", "${imagen}:latest"))
    [void](Invoke-Tool $docker $subir)
  }
  [void](Invoke-Tool $docker @('rmi', "${imagen}:anterior"))
}

# Atiende al Hub mientras la web está en uso: lista carpetas, muestra documentos y lo actualiza cuando se lo piden.
# En las carpetas de documentos no escribe ni copia nada.
function Start-DocsService([string]$Clave) {
  $fallas = 0
  while ($fallas -lt 10) {
    try {
      $p = New-HubRequest 'next' $Clave; $p.ContentLength = 0
      $r = $p.GetResponse(); $fallas = 0
      $lector = New-Object System.IO.StreamReader($r.GetResponseStream(), [System.Text.Encoding]::UTF8)
      $texto = $lector.ReadToEnd(); $lector.Close(); $r.Close()
    } catch {
      $e = $_.Exception.GetBaseException()
      if ($e -is [System.Net.WebException] -and $e.Response) { return }   # el Hub lo dio por terminado
      $fallas++; Start-Sleep 1; continue
    }
    if (-not $texto) { continue }
    $t = @{}
    foreach ($linea in $texto -split "`n") { $k, $v = $linea -split '=', 2; if ($k) { $t[$k] = $v } }
    $origen = $null; $salida = ''
    try {
      $p = New-HubRequest "result/$($t.id)" $Clave
      try {
        if ($t.accion -eq 'raices') { $salida = Get-Places }
        elseif ($t.accion -in 'version', 'descargar', 'revertir', 'instalar') {
          Initialize-Update
          if ($t.accion -eq 'version') { $salida = Get-Version }
          elseif ($t.accion -eq 'descargar') { $salida = Update-Code }
          elseif ($t.accion -eq 'revertir') { Undo-Code }
          elseif ($t.actualizacion -match '^[0-9a-f]{16}$') { $salida = Build-Hub $t.renovar }
        }
        else {
          $ruta = Resolve-Doc $t.raiz $t.ruta
          if ($t.accion -eq 'listar') { $salida = Get-Listing $ruta }
          elseif ($t.accion -eq 'recorrer') { $salida = Get-Tree $ruta }
          elseif ($t.accion -eq 'guardar') { $salida = Save-Copy $ruta $t.nombre $t.contenido }
          elseif ($t.accion -eq 'leer') { $origen = New-Object System.IO.FileStream($ruta, 'Open', 'Read', 'ReadWrite, Delete') }
          else { throw 'acción desconocida' }
        }
        if (-not $origen) { $origen = New-Object System.IO.MemoryStream(, [System.Text.Encoding]::UTF8.GetBytes($salida)) }
      } catch {
        $e = $_.Exception.GetBaseException()
        $codigo = if ($e -is [System.IO.DirectoryNotFoundException] -or $e -is [System.IO.FileNotFoundException]) { 'no-existe' }
          elseif ($e -is [UnauthorizedAccessException]) { 'sin-permiso' } else { 'no-disponible' }
        $p.Headers.Add('X-AdminHub-Error', $codigo)
        $origen = New-Object System.IO.MemoryStream
      }
      $p.AllowWriteStreamBuffering = $false; $p.ContentLength = $origen.Length
      $destino = $p.GetRequestStream(); $origen.CopyTo($destino); $destino.Close()
      $p.GetResponse().Close()
    } catch { } finally { if ($origen) { $origen.Dispose() } }
    if ($t.accion -eq 'instalar' -and $salida -eq 'ok') { Restart-Hub $t.actualizacion; return }
  }
}

if ($Enlace -cnotmatch '^adminhub://abrir/([A-Za-z0-9_-]{43})/?$') { Show-Problem 'El enlace no es válido.' }
$pase = $Matches[1]

$proyecto = Split-Path -Parent $PSScriptRoot
$config = @{ HUB_PORT = '8420'; DOCS_DIR = './documentos' }
$archivoEnv = Join-Path $proyecto '.env'
if (Test-Path -LiteralPath $archivoEnv) {
  foreach ($linea in Get-Content -LiteralPath $archivoEnv -Encoding UTF8) {
    if ($linea -match '^\s*([A-Z_]+)\s*=\s*(.*?)\s*$') { $config[$Matches[1]] = $Matches[2].Trim('"', "'") }
  }
}
if ($env:ADMINHUB_PORT) { $config.HUB_PORT = $env:ADMINHUB_PORT }
if ($env:ADMINHUB_DOCS) { $config.DOCS_ORIGINAL = $env:ADMINHUB_DOCS }

try {
  $pedido = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$($config.HUB_PORT)/api/launch/$pase")
  $pedido.Method = 'POST'; $pedido.ContentLength = 0; $pedido.Timeout = 10000; $pedido.Proxy = $null
  $pedido.Headers.Add('X-AdminHub-Asistente', '1')
  $respuesta = $pedido.GetResponse()
  $lector = New-Object System.IO.StreamReader($respuesta.GetResponseStream(), [System.Text.Encoding]::UTF8)
  $texto = $lector.ReadToEnd(); $lector.Close()
} catch { Show-Problem 'El enlace ya se usó o venció. Volvé a abrirlo desde el Hub.' }
$d = @{}
foreach ($linea in $texto -split "`n") { $k, $v = $linea -split '=', 2; if ($k) { $d[$k] = $v } }

if ($d.puerto -and $d.puerto -notmatch '^\d{1,5}$') { Show-Problem 'Respuesta inesperada del Hub.' }
switch ($d.tipo) {
  'rdp' { Open-Program (Join-Path $env:SystemRoot 'System32\mstsc.exe') "/v:127.0.0.1:$($d.puerto)" }
  'vnc' {
    $visor = Find-Program @($config.VNC_VIEWER, 'C:\Program Files\TightVNC\tvnviewer.exe', 'C:\Program Files\TigerVNC\vncviewer.exe',
      'C:\Program Files\RealVNC\VNC Viewer\vncviewer.exe', 'C:\Program Files\uvnc bvba\UltraVNC\vncviewer.exe', 'vncviewer.exe')
    if (-not $visor) { Show-Problem 'No encontré un visor VNC. Instalá TightVNC o indicá su ruta en VNC_VIEWER, en el archivo .env.' }
    Open-Program $visor "127.0.0.1::$($d.puerto)"
  }
  'terminal' {
    if ($d.contenedor -notmatch '^[0-9a-f]{12}$') { Show-Problem 'Respuesta inesperada del Hub.' }
    $docker = Find-Program @('docker.exe', 'C:\Program Files\Docker\Docker\resources\bin\docker.exe')
    if (-not $docker) { Show-Problem 'No encontré el comando docker.' }
    $orden = "exec -it $($d.contenedor) /x11/native.sh abrir"
    $wt = Find-Program @('wt.exe')
    $titulo = $d.nombre -replace '[^\p{L}\p{N} ._-]', ' '
    if ($wt) { Open-Program $wt "-w 0 new-tab --title `"$titulo`" --suppressApplicationTitle `"$docker`" $orden" } else { Open-Program $docker $orden }
    if ($Simular) { return }
    # Docker no avisa al contenedor si se cierra la ventana: sin esto, la sesión SSH quedaría abierta.
    $sesion = $null
    for ($i = 0; $i -lt 20 -and -not $sesion; $i++) {
      Start-Sleep -Milliseconds 500
      $sesion = Get-CimInstance Win32_Process -Filter "Name='docker.exe'" | Where-Object { $_.CommandLine -like "*$orden*" } | Select-Object -First 1
    }
    if ($sesion) { Wait-Process -Id $sesion.ProcessId -ErrorAction SilentlyContinue }
    $ErrorActionPreference = 'SilentlyContinue'
    & $docker kill $d.contenedor 2>&1 | Out-Null
    exit 0
  }
  'archivo' {
    try { $ruta = Resolve-Doc $d.raiz $d.ruta } catch { Show-Problem 'La ruta está fuera de la carpeta de documentos.' }
    if (-not (Test-Path -LiteralPath $ruta)) { Show-Problem "No encuentro el original:`n$ruta" }
    # Una carpeta se abre; si en realidad es un archivo, se abre la carpeta que lo contiene.
    if ($d.carpeta -and -not (Test-Path -LiteralPath $ruta -PathType Container)) { $ruta = Split-Path -Parent $ruta }
    if ($Simular) { Write-Output "ORIGINAL $ruta"; return }
    try { Invoke-Item -LiteralPath $ruta } catch { Start-Process rundll32.exe -ArgumentList "shell32.dll,OpenAs_RunDLL $ruta" }
  }
  'navegador' {
    if ($d.cliente -notmatch '^[0-9a-f]{10}$' -or $d.puerto -notmatch '^\d{4,5}$' -or $d.url -notmatch '^(https?://[A-Za-z0-9._-]+(:\d{1,5})?/)?$') { Show-Problem 'Respuesta inesperada del Hub.' }
    # El predeterminado, si permite elegir la salida por ventana (los basados en Chromium). Si no, Edge o Chrome.
    $id = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice' -ErrorAction SilentlyContinue).ProgId
    $rutas = @('Microsoft\Edge\Application\msedge.exe', 'Google\Chrome\Application\chrome.exe', 'BraveSoftware\Brave-Browser\Application\brave.exe')
    if ($id -like 'Chrome*') { $rutas = @($rutas[1]) + $rutas } elseif ($id -like 'Brave*') { $rutas = @($rutas[2]) + $rutas }
    $navegador = Find-Program @(foreach ($r in $rutas) { foreach ($b in $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) { if ($b) { "$b\$r" } } })
    if (-not $navegador) { Show-Problem 'Instalá Edge, Chrome o Brave para navegar por la VPN.' }
    # Un perfil por cliente: cada ventana sale por su VPN y no mezcla sesiones con las de otro ni con tu navegación.
    $perfil = Join-Path $env:LOCALAPPDATA "AdminHub\navegador\$($d.cliente)"
    $pagina = if ($d.url) { $d.url } else { 'about:blank' }
    Open-Program $navegador "--user-data-dir=`"$perfil`" --proxy-server=socks5://127.0.0.1:$($d.puerto) --no-first-run --no-default-browser-check --disable-sync --new-window $pagina"
  }
  'servicio' {
    # Las instalaciones anteriores mostraban una ventana: se corrige el registro, solo si apunta a este mismo archivo.
    try {
      $orden = (Get-Item 'HKCU:\Software\Classes\adminhub\shell\open\command').GetValue('')
      if ($orden -like "*`"$PSCommandPath`"*" -and $orden -notlike '*--headless*') { & (Join-Path $PSScriptRoot 'instalar.ps1') 6>$null }
    } catch { }
    Start-DocsService $d.clave
  }
  default { Show-Problem 'Actualizá el asistente: no conozco esa acción.' }
}
