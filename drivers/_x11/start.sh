#!/bin/bash
# DISPLAY_N, SIZE, LETRA (tamaño, de 0 a 6): los define el Hub. Los secretos llegan en ~/cfg y pasan a memoria.
set -euo pipefail
. /x11/common.sh
prepare
export DISPLAY=:$DISPLAY_N XAUTHORITY=/run/hub/xauth
xauth -q add "$DISPLAY" . "$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"

# Solo escucha en 127.0.0.1 de la red de este cliente, donde está su guacd.
Xvnc "$DISPLAY" -rfbport $((5900 + DISPLAY_N)) -localhost -SecurityTypes None -auth "$XAUTHORITY" \
  -geometry "$SIZE" -depth 24 -AlwaysShared -nolisten tcp >/run/hub/xvnc.log 2>&1 &
for _ in $(seq 100); do xset q >/dev/null 2>&1 && break; sleep 0.1; done
xset q >/dev/null 2>&1 || { cat /run/hub/xvnc.log; echo "No se pudo iniciar la pantalla"; exit 1; }
xsetroot -solid '#0c1011'
xrdb -merge /x11/Xresources
openbox --config-file /x11/rc.xml >/dev/null 2>&1 &
echo "LISTO"
xterm -xrm "XTerm*initialFont: $((${LETRA:-2} + 1))" -name consola -T Consola -e /x11/ssh.sh
