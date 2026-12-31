#!/bin/bash
# Asistente de Admin Hub para Linux. Lo invoca el navegador con adminhub://abrir/<pase>.
# Canjea el pase en el Hub local y abre el programa. Nunca recibe contraseñas.
set -uo pipefail
proyecto=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)

problema() {
  if [ -n "${SIMULAR:-}" ]; then echo "PROBLEMA $1"
  elif command -v zenity >/dev/null; then zenity --warning --title='Admin Hub' --no-markup --text="$1"
  elif command -v kdialog >/dev/null; then kdialog --title 'Admin Hub' --sorry "$1"
  else notify-send 'Admin Hub' "$1" 2>/dev/null || echo "$1" >&2; fi
  exit 1
}
abrir() { if [ -n "${SIMULAR:-}" ]; then echo "ABRIR $*"; else setsid "$@" >/dev/null 2>&1 & fi; }
config() { # variable, valor por defecto
  local v; v=$(sed -nE "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*(.*[^[:space:]])[[:space:]]*$/\1/p" "$proyecto/.env" 2>/dev/null | tail -1)
  v=${v#[\"\']}; v=${v%[\"\']}; printf '%s' "${v:-${2:-}}"
}
en_terminal() {
  local t
  for t in x-terminal-emulator gnome-terminal konsole xfce4-terminal kitty alacritty xterm; do
    command -v $t >/dev/null || continue
    case $t in gnome-terminal) abrir $t -- "$@" ;; xfce4-terminal) abrir $t -x "$@" ;; kitty) abrir $t "$@" ;; *) abrir $t -e "$@" ;; esac
    return
  done
  problema 'No encontré una terminal instalada.'
}

# Ruta completa de un documento. Una carpeta sin / inicial es relativa a DOCS_DIR (versiones anteriores).
ruta_doc() { # raíz, ruta
  local r=$1 base f
  if [[ $r != /* ]]; then
    base=${ADMINHUB_DOCS:-$(config DOCS_ORIGINAL "$(config DOCS_DIR ./documentos)")}
    [[ $base == /* ]] || base=$proyecto/$base
    r=$base/$r
  fi
  r=$(realpath -ms -- "$r"); f=$(realpath -ms -- "$r/$2")
  [[ $f == "$r" || $f == "${r%/}"/* ]] && printf '%s' "$f"
}

lugares() {
  local d docs
  docs=$(xdg-user-dir DOCUMENTS 2>/dev/null)
  printf 'Carpeta personal\t%s\n' "$HOME"
  if [ -d "${docs:-}" ] && [ "$docs" != "$HOME" ]; then printf 'Documentos\t%s\n' "$docs"; fi
  for d in /media/"$USER"/* /run/media/"$USER"/* /mnt/* /run/user/"$UID"/gvfs/*; do
    if [ -d "$d" ]; then printf '%s\t%s\n' "${d##*/}" "$d"; fi
  done
  printf 'Todo el equipo\t/\n'
}
recorrer() {
  timeout 12 find -H "$1" -mindepth 1 -maxdepth 16 -name '.*' -prune -o -mindepth 1 -printf '%Y\t0\t0\t%P\n' 2>/dev/null | head -n 100000
  local s=("${PIPESTATUS[@]}")
  if [ "${s[0]}" = 124 ] || [ "${s[0]}" = 141 ]; then echo '!'; fi
}

# Copia de seguridad del Hub: un archivo cifrado por día. Solo escribe y borra archivos con ese nombre, y deja los últimos 30.
guardar() { # carpeta, nombre, contenido
  local destino v
  [[ $2 =~ ^adminhub-[0-9a-f]{8}$ && $3 == '{"version":'* ]] || { echo no-disponible; return; }
  [ -w "$1" ] || { echo sin-permiso; return; }
  destino=${1%/}/$2-$(date +%F).json
  if ! { (umask 077; printf '%s' "$3" > "$destino.tmp") && mv -f -- "$destino.tmp" "$destino"; } 2>/dev/null; then rm -f -- "$destino.tmp"; echo no-disponible; return; fi
  for v in "${1%/}/$2"-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].json; do printf '%s\n' "$v"; done | sort | head -n -30 | while IFS= read -r v; do rm -f -- "$v"; done
}

# Actualización del Hub. Usa la sesión de Git del usuario, sin preguntar nada, y solo avanza: nunca vuelve a una versión anterior.
# Cuentan las versiones publicadas, que son las etiquetas vX.Y.Z del remoto, y no lo último de la rama. Se copian en refs/versiones,
# aparte de las etiquetas locales: así, una que se retiró deja de ofrecerse.
anterior=''
en_git() {
  GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never GIT_SSH_COMMAND=${GIT_SSH_COMMAND:-$(git -C "$proyecto" config core.sshCommand || echo ssh -oBatchMode=yes)} \
    git -C "$proyecto" -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30 "$@" 2>/dev/null
}
en_compose() { (cd "$proyecto" && docker compose "$@" 2>&1); }
# La más nueva de las publicadas. Con --merged=HEAD, de las que esta copia ya incluye.
publicada() { en_git for-each-ref --sort=-version:refname --format='%(refname:lstrip=2)' "$@" refs/versiones | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -1; }
# Qué versión es esta copia: 1.2.0, o 1.2.0+3 si además tiene 3 cambios sin publicar.
etiqueta() {
  local v n; v=$(publicada --merged=HEAD)
  [ -n "$v" ] || { en_git log -1 --format=%h; return; }
  n=$(en_git rev-list --count "refs/versiones/$v..HEAD"); [ "$n" != 0 ] || n=''
  echo "${v#v}${n:++$n}"
}
actual() { printf 'v\t%s\t%s\n' "$(etiqueta)" "$(en_git log -1 --format=%ct)"; }
version() {
  local rama remoto v
  command -v git >/dev/null || { printf 'x\tsin-git\n'; return; }
  rama=$(en_git rev-parse --abbrev-ref HEAD) || { printf 'x\tsin-repo\n'; return; }
  remoto=$(en_git config "branch.$rama.remote") || { actual; printf 'x\tsin-remoto\n'; return; }
  en_git fetch -q --no-tags --prune "$remoto" '+refs/tags/v*:refs/versiones/v*' || { actual; printf 'x\tsin-acceso\n'; return; }
  actual; v=$(publicada); [ -n "$v" ] || return
  printf 'n\t%s\n' "${v#v}"
  en_git log -n 50 --format='c%x09%h%x09%ct%x09%s' "HEAD..refs/versiones/$v"
}
descargar() {
  anterior=$(en_git rev-parse HEAD)
  if en_git merge -q --ff-only "refs/versiones/$(publicada)^0" >/dev/null; then salida=$(actual); else anterior=''; salida=$'x\tno-avanza'; fi
}
# --keep conserva los cambios locales y se detiene si los pisaría.
revertir() { if [ -n "$anterior" ]; then en_git reset -q --keep "$anterior"; anterior=''; fi; }
construir() { # renovar
  local imagen; imagen=$(config HUB_PREFIX adminhub)/hub
  docker tag "$(docker inspect -f '{{.Image}}' "$(en_compose ps -q hub)")" "$imagen:anterior" >/dev/null 2>&1
  if salida=$(en_compose build ${1:+--pull --no-cache} hub); then salida=ok
  else salida=$'x\t'$(tail -n 12 <<<"$salida"); revertir; docker tag "$imagen:anterior" "$imagen:latest"; docker rmi "$imagen:anterior"; fi >/dev/null 2>&1
}
reiniciar() { # actualización
  local imagen; imagen=$(config HUB_PREFIX adminhub)/hub
  export HUB_VERSION HUB_UPDATE=$1:ok; HUB_VERSION=$(etiqueta)
  if ! en_compose up -d --no-build --wait --wait-timeout 90; then
    revertir; HUB_UPDATE=$1:error; HUB_VERSION=$(etiqueta)
    docker tag "$imagen:anterior" "$imagen:latest"
    en_compose up -d --no-build --wait --wait-timeout 90
  fi
  docker rmi "$imagen:anterior"
}

# Atiende al Hub mientras la web está en uso: lista carpetas, muestra documentos y lo actualiza cuando se lo piden.
# En las carpetas de documentos no escribe ni copia nada.
servicio() { # clave
  local url=http://127.0.0.1:$puerto_hub/api/assistant fallas=0 codigo ruta accion id error salida
  local pedir=(curl -sS --noproxy '*' -X POST -H "X-AdminHub-Asistente: $1" -H 'Content-Type: application/octet-stream')
  while [ $fallas -lt 10 ]; do
    if ! texto=$("${pedir[@]}" -m 40 -w '\nhttp=%{http_code}\n' "$url/next" 2>/dev/null); then fallas=$((fallas + 1)); sleep 1; continue; fi
    fallas=0; codigo=$(dato http)
    [ "$codigo" = 204 ] && continue
    [ "$codigo" = 200 ] || return 0   # el Hub lo dio por terminado
    id=$(dato id); accion=$(dato accion); error=''
    [[ $id =~ ^[0-9a-f]{16}$ ]] || return 1
    case $accion in
      version | descargar | revertir | instalar)
        salida=''
        case $accion in
          version) salida=$(version) ;;
          instalar) if [[ $(dato actualizacion) =~ ^[0-9a-f]{16}$ ]]; then construir "$(dato renovar)"; fi ;;
          *) $accion ;;
        esac
        "${pedir[@]}" --data-binary "@-" "$url/result/$id" <<<"$salida" >/dev/null 2>&1
        if [ "$accion$salida" = instalarok ]; then reiniciar "$(dato actualizacion)" >/dev/null 2>&1; return 0; fi
        continue ;;
    esac
    ruta=$(ruta_doc "$(dato raiz)" "$(dato ruta)") || error=no-existe
    if [ "$accion" != raices ] && [ -z "$error" ]; then
      if [ ! -e "$ruta" ]; then error=no-existe
      elif [ "$accion" = leer ] && [ ! -f "$ruta" ]; then error=no-existe
      elif [ "$accion" != leer ] && [ ! -d "$ruta" ]; then error=no-existe
      elif [ ! -r "$ruta" ]; then error=sin-permiso; fi
    fi
    if [ "$accion" = guardar ] && [ -z "$error" ]; then error=$(guardar "$ruta" "$(dato nombre)" "$(dato contenido)"); fi
    if [ -n "$error" ]; then "${pedir[@]}" -H "X-AdminHub-Error: $error" -d '' "$url/result/$id"
    else
      case $accion in
        raices) lugares ;;
        listar) printf 'r\t%s\n' "$ruta"; find -H "$ruta" -mindepth 1 -maxdepth 1 -printf '%Y\t%s\t%T@\t%f\n' 2>/dev/null ;;
        recorrer) recorrer "$ruta" ;;
        leer) cat -- "$ruta" ;;
        guardar) echo ok ;;
      esac | "${pedir[@]}" -T - "$url/result/$id"
    fi >/dev/null 2>&1
  done
}

[[ ${1:-} =~ ^adminhub://abrir/([A-Za-z0-9_-]{43})/?$ ]] || problema 'El enlace no es válido.'
puerto_hub=${ADMINHUB_PORT:-$(config HUB_PORT 8420)}
texto=$(curl -fsS --noproxy '*' -m 10 -X POST -H 'X-AdminHub-Asistente: 1' "http://127.0.0.1:$puerto_hub/api/launch/${BASH_REMATCH[1]}") ||
  problema 'El enlace ya se usó o venció. Volvé a abrirlo desde el Hub.'
dato() { sed -n "s/^$1=//p" <<<"$texto" | head -1; }

puerto=$(dato puerto)
[[ $puerto =~ ^[0-9]{0,5}$ ]] || problema 'Respuesta inesperada del Hub.'
case $(dato tipo) in
  rdp)
    usuario=$(dato usuario)
    if command -v remmina >/dev/null; then abrir remmina -c "rdp://127.0.0.1:$puerto"
    else
      cliente=$(command -v xfreerdp3 || command -v xfreerdp) || problema 'Instalá Remmina o FreeRDP para abrir RDP.'
      en_terminal "$cliente" "/v:127.0.0.1:$puerto" ${usuario:+"/u:$usuario"} /dynamic-resolution +clipboard
    fi ;;
  vnc)
    visor=$(config VNC_VIEWER)
    [ -n "$visor" ] || visor=$(command -v vncviewer || command -v xtightvncviewer) || true
    if [ -n "$visor" ]; then abrir "$visor" "127.0.0.1::$puerto"
    elif command -v remmina >/dev/null; then abrir remmina -c "vnc://127.0.0.1:$puerto"
    else problema 'Instalá TigerVNC o Remmina para abrir VNC.'; fi ;;
  terminal)
    contenedor=$(dato contenedor)
    [[ $contenedor =~ ^[0-9a-f]{12}$ ]] || problema 'Respuesta inesperada del Hub.'
    en_terminal docker exec -it "$contenedor" /x11/native.sh abrir
    [ -z "${SIMULAR:-}" ] || exit 0
    # Docker no avisa al contenedor si se cierra la ventana: sin esto, la sesión SSH quedaría abierta.
    command -v pgrep >/dev/null || exit 0
    for _ in $(seq 20); do pgrep -f "exec -it $contenedor" >/dev/null && break; sleep 0.5; done
    while pgrep -f "exec -it $contenedor" >/dev/null; do sleep 2; done
    docker kill "$contenedor" >/dev/null 2>&1
    exit 0 ;;
  archivo)
    ruta=$(ruta_doc "$(dato raiz)" "$(dato ruta)") || problema 'La ruta está fuera de la carpeta de documentos.'
    [ -e "$ruta" ] || problema "No encuentro el original: $ruta"
    # Una carpeta se abre; si en realidad es un archivo, se abre la carpeta que lo contiene.
    if [ -n "$(dato carpeta)" ] && [ ! -d "$ruta" ]; then ruta=$(dirname -- "$ruta"); fi
    if [ -n "${SIMULAR:-}" ]; then echo "ORIGINAL $ruta"; else abrir xdg-open "$ruta"; fi ;;
  navegador)
    cliente=$(dato cliente); url=$(dato url)
    [[ $cliente =~ ^[0-9a-f]{10}$ && $puerto =~ ^[0-9]{4,5}$ && $url =~ ^(https?://[A-Za-z0-9._-]+(:[0-9]{1,5})?/)?$ ]] || problema 'Respuesta inesperada del Hub.'
    navegador=''
    for n in microsoft-edge google-chrome brave-browser chromium chromium-browser firefox; do
      navegador=$(command -v $n) && break
    done
    [ -n "$navegador" ] || problema 'Instalá Chrome, Chromium, Edge o Firefox para navegar por la VPN.'
    # Un perfil por cliente: cada ventana sale por su VPN y no mezcla sesiones. Los programas snap solo escriben en su carpeta.
    base=${XDG_DATA_HOME:-$HOME/.local/share}/adminhub
    [[ $navegador != /snap/* ]] || base=$HOME/snap/${n%-browser}/common/adminhub
    perfil=$base/navegador/$n-$cliente
    mkdir -p -m 700 "$perfil"
    if [ $n = firefox ]; then
      printf 'user_pref("network.proxy.%s", %s);\n' type 1 socks '"127.0.0.1"' socks_port "$puerto" socks_version 5 socks_remote_dns true > "$perfil/user.js"
      abrir "$navegador" --no-remote --profile "$perfil" "${url:-about:blank}"
    else
      abrir "$navegador" "--user-data-dir=$perfil" "--proxy-server=socks5://127.0.0.1:$puerto" --no-first-run --no-default-browser-check --disable-sync --new-window "${url:-about:blank}"
    fi ;;
  servicio) servicio "$(dato clave)" ;;
  *) problema 'Actualizá el asistente: no conozco esa acción.' ;;
esac
