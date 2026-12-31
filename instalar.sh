#!/bin/bash
# Instalador de Admin Hub para Linux:  bash instalar.sh
# Funciona suelto o dentro del proyecto, y se puede repetir sin perder datos.
# Variables opcionales: ADMINHUB_DIR (carpeta), ADMINHUB_REPO (origen), ADMINHUB_SI=1 (no pregunta).
set -euo pipefail
repo=${ADMINHUB_REPO:-https://github.com/mateogal/admin-hub.git}
proyecto=${COMPOSE_PROJECT_NAME:-admin-hub}

paso() { printf '\n\033[36m> %s\033[0m\n' "$1"; }
bien() { printf '\033[32m  OK  %s\033[0m\n' "$1"; }
aviso() { printf '\033[33m  %s\033[0m\n' "$1"; }
fin() { printf '\n\033[31m%s\033[0m\n\n' "$1" >&2; exit 1; }
hay() { command -v "$1" >/dev/null 2>&1; }
pide() { [ -n "${ADMINHUB_SI:-}" ] && return 0; local r; read -rp "  $1 [S/n] " r </dev/tty || return 1; [[ ! $r =~ ^[[:space:]]*[nN] ]]; }
raiz() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }
# Recién agregado al grupo docker, el permiso rige en la próxima sesión; sg lo adelanta para este instalador.
con_sg=
dk() { if [ -n "$con_sg" ]; then sg docker -c "$(printf '%q ' docker "$@")"; else docker "$@"; fi; }
# La versión publicada más nueva (etiquetas vX.Y.Z). Lo que está en el repositorio sin publicar no se instala.
publicada() { git -C "$destino" for-each-ref --sort=-version:refname --format='%(refname:lstrip=2)' "$1" | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -1 || true; }
libre() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

echo; echo 'Instalador de Admin Hub'

paso 'Revisando el equipo'
[ "$(uname -s)" = Linux ] || fin 'Este instalador es para Linux. En Windows usá instalar.cmd.'
[ "$(uname -m)" = x86_64 ] || fin 'Admin Hub necesita un procesador x86-64.'
[ "$(id -u)" = 0 ] || hay sudo || fin 'Hace falta sudo, o ejecutarlo como administrador.'
aca=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
destino=${ADMINHUB_DIR:-$HOME/admin-hub}
[ -z "${ADMINHUB_DIR:-}" ] && [ -f "$aca/docker-compose.yml" ] && [ -f "$aca/hub/Dockerfile" ] && destino=$aca
gb=$(df -Pk "$HOME" | awk 'NR==2 { print int($4 / 1048576) }')
[ "$gb" -ge 6 ] || fin "Hay $gb GB libres y hacen falta unos 6."
wsl=; grep -qi microsoft /proc/version && wsl=1
bien "Linux compatible, $gb GB libres"

paquetes=()
for p in git curl; do hay $p || paquetes+=($p); done
hay xdg-mime || paquetes+=(xdg-utils)
if [ ${#paquetes[@]} -gt 0 ]; then
  paso "Programas que faltan: ${paquetes[*]}"
  pide '¿Los instalo?' || fin 'Instalación cancelada.'
  if hay apt-get; then raiz apt-get update -q && raiz apt-get install -yq "${paquetes[@]}"
  elif hay dnf; then raiz dnf install -y "${paquetes[@]}"
  elif hay pacman; then raiz pacman -Sy --needed --noconfirm "${paquetes[@]}"
  elif hay zypper; then raiz zypper --non-interactive install "${paquetes[@]}"
  else fin "Instalá con tu gestor de paquetes: ${paquetes[*]}. Después volvé a ejecutar esto."; fi
fi

paso 'Revisando Docker'
if ! hay docker; then
  [ -z "$wsl" ] || aviso 'Estás en WSL. Si ya usás Docker Desktop, cancelá y activá esta distribución en Settings, Resources, WSL integration.'
  pide 'Falta Docker. ¿Lo instalo con el script oficial (get.docker.com)?' || fin 'Instalación cancelada.'
  if hay pacman; then raiz pacman -Sy --needed --noconfirm docker docker-compose docker-buildx
  else
    t=$(mktemp); curl -fsSL https://get.docker.com -o "$t" || fin 'No se pudo descargar el instalador de Docker.'
    raiz sh "$t" || fin 'Docker no se pudo instalar en esta distribución. Seguí https://docs.docker.com/engine/install/ y volvé a ejecutar esto.'
    rm -f "$t"
  fi
fi
if ! docker info >/dev/null 2>&1 && ! raiz docker info >/dev/null 2>&1; then
  if [ -d /run/systemd/system ]; then raiz systemctl enable --now docker; else raiz service docker start; fi || true
  for _ in $(seq 30); do raiz docker info >/dev/null 2>&1 && break; sleep 1; done
  raiz docker info >/dev/null 2>&1 || fin 'Docker no arrancó. Mirá el motivo con: sudo journalctl -u docker'
fi
nuevo_grupo=
if ! docker info >/dev/null 2>&1; then
  if ! id -nG "$(id -un)" | grep -qw docker; then
    aviso 'Tu usuario necesita estar en el grupo docker. Ese grupo equivale a tener permisos de administrador.'
    pide "¿Agrego a $(id -un)?" || fin 'Instalación cancelada.'
    getent group docker >/dev/null || raiz groupadd docker
    raiz usermod -aG docker "$(id -un)"
  fi
  con_sg=1; nuevo_grupo=1
  dk info >/dev/null 2>&1 || fin 'Cerrá la sesión, volvé a entrar y ejecutá esto de nuevo.'
fi
dk compose version >/dev/null 2>&1 || fin 'Falta Docker Compose v2 (paquete docker-compose-plugin).'
bien 'Docker en marcha'
# Fortinet SSL y L2TP usan PPP. Solo se avisa: las demás VPN no lo necesitan.
if [ -z "$wsl" ] && hay modinfo && [ ! -e /dev/ppp ] && ! modinfo ppp_async >/dev/null 2>&1; then
  aviso 'Tu kernel no trae ppp_async, que usan Fortinet SSL y L2TP. En Ubuntu: sudo apt install linux-modules-extra-$(uname -r)'
fi

paso 'Descargando Admin Hub'
# Un segundo Hub en el mismo equipo usaría los mismos contenedores que el primero.
id=$(dk ps -aq --filter "label=com.docker.compose.project=$proyecto" --filter label=com.docker.compose.service=hub | head -1)
if [ -n "$id" ]; then
  previo=$(dk inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$id")
  if [ -f "$previo/docker-compose.yml" ] && [ "$(readlink -f "$previo")" != "$(readlink -m "$destino")" ]; then aviso "Ya estaba instalado en $previo. Sigo con esa copia."; destino=$previo; fi
fi
if [ -f "$destino/docker-compose.yml" ]; then
  if [ -e "$destino/.git" ]; then
    { git -C "$destino" fetch -q --no-tags --prune origin '+refs/tags/v*:refs/versiones/v*' && version=$(publicada refs/versiones) && [ -n "$version" ] &&
      git -C "$destino" merge -q --ff-only "refs/versiones/$version^0"; } || aviso 'No se pudo traer la última versión. Sigo con la que está.'
  else aviso 'Esta copia no viene de Git: funciona, pero no va a poder actualizarse desde la web.'; fi
else
  [ -z "$(ls -A "$destino" 2>/dev/null)" ] || fin "La carpeta $destino ya existe y tiene otras cosas. Movela o borrala, y volvé a ejecutar esto."
  echo '  Si GitHub pide usuario y contraseña, la contraseña es un token de acceso. Con GitHub CLI es más simple: gh auth login && gh auth setup-git'
  git clone "$repo" "$destino" || fin 'No se pudo descargar. El proyecto puede ser privado: pedile acceso en GitHub a quien te pasó este archivo.'
  version=$(publicada refs/tags)
  [ -z "$version" ] || git -C "$destino" reset -q --hard "refs/tags/$version^0"
fi
bien "$destino"

paso 'Configurando'
# Solo se agrega lo que falta: lo que ya eligió la persona se respeta.
valor() { sed -nE "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*(.*[^[:space:]])[[:space:]]*$/\1/p" "$destino/.env" 2>/dev/null | tail -1 || true; }
agrega() { [ ! -s "$destino/.env" ] || [ -z "$(tail -c1 "$destino/.env")" ] || echo >> "$destino/.env"; echo "$1" >> "$destino/.env"; }
puerto=$(valor HUB_PORT)
if [ -z "$id" ]; then
  if [ -z "$puerto" ]; then
    for p in $(seq 8420 8429); do if libre "$p"; then puerto=$p; break; fi; done
    [ -n "$puerto" ] || fin 'Los puertos 8420 a 8429 están ocupados. Elegí otro con HUB_PORT en el archivo .env.'
    if [ "$puerto" != 8420 ]; then aviso "El puerto 8420 está ocupado: uso el $puerto."; agrega "HUB_PORT=$puerto"; fi
  fi
  if [ -z "$(valor NATIVE_PORTS)" ]; then
    desde=
    for d in 8430 8530 8630 8730; do
      ok=1; for i in $(seq "$d" $((d + 19))); do libre "$i" || { ok=; break; }; done
      if [ -n "$ok" ]; then desde=$d; break; fi
    done
    [ -n "$desde" ] || fin 'No encontré 20 puertos libres seguidos. Elegilos con NATIVE_PORTS en el archivo .env.'
    [ "$desde" = 8430 ] || agrega "NATIVE_PORTS=$desde-$((desde + 19))"
  fi
fi
url=http://localhost:${puerto:-8420}
bien "$url"

paso 'Preparando y levantando el Hub (la primera vez tarda varios minutos)'
cd "$destino"
dk compose up -d --build --wait || fin 'No se pudo levantar. El motivo está arriba. Si dice "429" o "rate limit", Docker Hub limitó las descargas: probá en una hora.'
bien 'El Hub está en marcha'

paso 'Instalando el asistente y el acceso directo'
bash "$destino/asistente/instalar.sh" || aviso 'El asistente no se pudo instalar: no vas a poder abrir programas ni documentos del equipo. Mirá el README.'
apps=${XDG_DATA_HOME:-$HOME/.local/share}/applications; mkdir -p "$apps"
printf '[Desktop Entry]\nType=Application\nName=Admin Hub\nComment=Clientes, VPN y equipos\nExec=xdg-open %s\nIcon=network-workgroup\nCategories=Network;\n' "$url" > "$apps/adminhub-web.desktop"
[ -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || xdg-open "$url" >/dev/null 2>&1 || true

printf '\n\033[32mListo. Admin Hub está en %s\033[0m\n' "$url"
echo 'Al abrirlo, creá tu contraseña maestra. Tus clientes y claves quedan solo en este equipo.'
[ -z "$nuevo_grupo" ] || aviso 'Cerrá la sesión y volvé a entrar para usar Docker sin sudo: lo necesitan las actualizaciones desde la web.'
