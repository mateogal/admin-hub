# Funciones para los plugins:  . /hub/lib.sh
RT=/run/hub
SECRET=$RT/secret   # archivos con credenciales: se borran solos cuando el túnel está activo

# cfg clave [valor_por_defecto]
cfg() { if [ -s "$RT/cfg/$1" ]; then cat "$RT/cfg/$1"; else printf '%s' "${2:-}"; fi; }

die() { echo "ERROR: $*" >&2; exit 1; }

resolve() {
  local ip; ip=$(getent ahostsv4 "$1" | awk 'NR==1{print $1}') || true
  [ -n "$ip" ] || die "No se pudo resolver el servidor '$1'"
  echo "$ip"
}

# Fija la ruta al servidor VPN por la salida normal, para que no entre en el túnel.
pin_server() {
  local gw; gw=$(ip -4 route show default | awk 'NR==1{print $3}')
  ip -4 route get "$1" | grep -q ' via ' && ip route replace "$1/32" via "$gw" || true
}

# add_routes interfaz "red1, red2"   (vacío = todo el tráfico por la VPN)
add_routes() {
  local nets; nets=$(tr ',;\n' '   ' <<<"$2")
  if [ -z "${nets// /}" ]; then ip route replace default dev "$1"; return; fi
  for n in $nets; do ip route replace "$n" dev "$1" || die "Red inválida: $n"; done
}

# set_dns "ip1 ip2"   (se escribe sin reemplazar el archivo: lo comparte guacd)
set_dns() {
  local out="" s
  for s in $(tr ',;\n' '   ' <<<"$1"); do
    [[ $s =~ ^[0-9a-fA-F.:]+$ ]] && out+="nameserver $s"$'\n' || out+="search $s"$'\n'
  done
  [ -z "$out" ] || printf '%s' "$out" > /etc/resolv.conf
}
