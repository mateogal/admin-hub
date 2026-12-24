# Registra el asistente para tu usuario de Windows (no requiere administrador).
#   Instalar:     powershell -ExecutionPolicy Bypass -File asistente\instalar.ps1
#   Desinstalar:  powershell -ExecutionPolicy Bypass -File asistente\instalar.ps1 -Desinstalar
param([switch]$Desinstalar)
$ErrorActionPreference = 'Stop'
$clave = 'HKCU:\Software\Classes\adminhub'
if ($Desinstalar) {
  if (Test-Path $clave) { Remove-Item $clave -Recurse }
  Write-Host 'Asistente desinstalado.'
  return
}
$script = Join-Path $PSScriptRoot 'abrir.ps1'
$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
# Con Windows Terminal como terminal predeterminada, -WindowStyle Hidden deja la ventana a la vista: conhost --headless no crea ninguna.
$conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
New-Item "$clave\shell\open\command" -Force | Out-Null
Set-ItemProperty $clave '(default)' 'URL:Admin Hub'
Set-ItemProperty $clave 'URL Protocol' ''
Set-ItemProperty "$clave\shell\open\command" '(default)' "`"$conhost`" --headless `"$ps`" -NoProfile -ExecutionPolicy Bypass -File `"$script`" `"%1`""
Write-Host 'Asistente instalado. Si movés la carpeta del proyecto, ejecutá esto de nuevo.'
