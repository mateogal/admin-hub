#!/bin/bash
. /x11/common.sh
host=$(get host); user=$(get username)
# Para el historial: el Hub lee en el registro del contenedor cuándo se entró al equipo y cuándo terminó.
LOG=/proc/1/fd/1
if [ "$(get protocol)" = telnet ]; then
  port=$(get port); rm -rf "$C"
  # telnet no avisa cuándo conecta: se mira el estado de su propia conexión.
  (
    me=$BASHPID
    while sleep 0.5 && [ -d /proc/$me ]; do
      for s in $(readlink /proc/$me/fd/* 2>/dev/null | sed -n 's/^socket:\[\(.*\)\]$/\1/p'); do
        if cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk -v s="$s" '$4 == "01" && $10 == s { ok = 1 } END { exit !ok }'; then
          touch /run/hub/entro; echo ENTRO > $LOG; exit
        fi
      done
    done &
    exec telnet "$host" "$port"
  )
  echo FIN > $LOG
  if [ ! -e /run/hub/entro ]; then echo; read -rp "No se pudo conectar. Enter para cerrar… " _; fi
  exit 0
fi
[ -n "$user" ] || read -rp "Usuario para $host: " user
ssh_options
if [ -s "$C/password" ]; then export SSH_ASKPASS=/x11/askpass.sh SSH_ASKPASS_REQUIRE=force; fi
load_key key
[ -z "${DISPLAY:-}" ] || OPTS+=(-Y)
ssh "${OPTS[@]}" -l "$user" -o PermitLocalCommand=yes -o LocalCommand="rm -rf $C; echo ENTRO > $LOG" -- "$host"
code=$?
echo FIN > $LOG
rm -rf "$C"
[ -z "${SSH_AGENT_PID:-}" ] || kill "$SSH_AGENT_PID" 2>/dev/null
# 255 = falló la conexión; cualquier otro código es el cierre normal de la sesión.
if [ $code -eq 255 ]; then echo; read -rp "Se cortó la conexión. Enter para cerrar… " _; fi
