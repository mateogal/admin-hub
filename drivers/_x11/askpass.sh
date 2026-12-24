#!/bin/bash
# Entrega la contraseña guardada una sola vez y la borra; lo demás se pregunta en la terminal.
f=/run/hub/cfg/password
if [[ ${1,,} =~ password|passphrase|contrase ]] && [ -s $f ]; then
  p=$(cat $f); rm -f $f; printf '%s\n' "$p"; exit
fi
{ printf '%s' "$1" >/dev/tty; } 2>/dev/null || exit 1
if [[ $1 == *yes/no* ]]; then read -r r </dev/tty; else read -rs r </dev/tty; echo >/dev/tty; fi
printf '%s\n' "$r"
