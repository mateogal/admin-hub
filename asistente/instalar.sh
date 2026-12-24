#!/bin/bash
# Registra el asistente para tu usuario de Linux.
#   Instalar:     bash asistente/instalar.sh
#   Desinstalar:  bash asistente/instalar.sh --desinstalar
set -euo pipefail
dir=${XDG_DATA_HOME:-$HOME/.local/share}/applications
archivo=$dir/adminhub.desktop
if [ "${1:-}" = --desinstalar ]; then rm -f "$archivo"; echo 'Asistente desinstalado.'; exit; fi
for p in curl xdg-mime; do command -v $p >/dev/null || { echo "Falta el programa '$p' (paquete curl o xdg-utils)."; exit 1; }; done
script=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)/abrir.sh
mkdir -p "$dir" "${XDG_CONFIG_HOME:-$HOME/.config}"
cat > "$archivo" <<D
[Desktop Entry]
Type=Application
Name=Admin Hub
Exec=/bin/bash "$script" %u
NoDisplay=true
MimeType=x-scheme-handler/adminhub;
D
xdg-mime default adminhub.desktop x-scheme-handler/adminhub
command -v update-desktop-database >/dev/null && update-desktop-database "$dir" || true
echo 'Asistente instalado. Si movés la carpeta del proyecto, ejecutá esto de nuevo.'
