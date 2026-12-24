#!/bin/bash
# Entrega la contraseña guardada una sola vez; lo demás (códigos, reintentos) se pregunta en la terminal.
if [[ ${1,,} =~ password|passphrase|contrase ]] && rm /run/hub/first 2>/dev/null; then
  cat /run/hub/cfg/password; echo; exit
fi
printf '%s' "$1" >/dev/tty
if [[ $1 == *yes/no* ]]; then read -r r </dev/tty; else read -rs r </dev/tty; echo >/dev/tty; fi
printf '%s\n' "$r"
