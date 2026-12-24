#!/bin/bash
# Sin argumentos: espera a la terminal del PC. Con "abrir": es la sesión dentro de esa terminal.
. /x11/common.sh
if [ "${1:-}" = abrir ]; then
  mkdir /run/hub/started 2>/dev/null || { echo "Esta sesión ya se usó. Abrila de nuevo desde el Hub."; exit 1; }
  trap 'touch /run/hub/done' EXIT
  /x11/ssh.sh
  exit 0   # así Windows Terminal cierra la pestaña
fi
prepare
echo LISTO
for _ in $(seq 60); do [ -d /run/hub/started ] && break; sleep 1; done
[ -d /run/hub/started ] || exit 1
until [ -e /run/hub/done ]; do sleep 1; done
