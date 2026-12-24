#!/bin/bash
. /x11/common.sh
host=$(get host); user=$(get username)
if [ "$(get protocol)" = telnet ]; then rm -rf "$C"; exec telnet "$host" "$(get port)"; fi
[ -n "$user" ] || read -rp "Usuario para $host: " user
ssh_options
if [ -s "$C/password" ]; then export SSH_ASKPASS=/x11/askpass.sh SSH_ASKPASS_REQUIRE=force; fi
load_key key
[ -z "${DISPLAY:-}" ] || OPTS+=(-Y)
ssh "${OPTS[@]}" -l "$user" -o PermitLocalCommand=yes -o LocalCommand="rm -rf $C" -- "$host"
code=$?
rm -rf "$C"
[ -z "${SSH_AGENT_PID:-}" ] || kill "$SSH_AGENT_PID" 2>/dev/null
# 255 = falló la conexión; cualquier otro código es el cierre normal de la sesión.
if [ $code -eq 255 ]; then echo; read -rp "Se cortó la conexión. Enter para cerrar… " _; fi
