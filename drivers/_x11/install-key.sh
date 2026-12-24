#!/bin/bash
# Instala una clave pública en el servidor y comprueba que sirva para entrar.
set -uo pipefail
. /x11/common.sh
prepare
host=$(get host); user=$(get username)
ssh_options
if [ -s "$C/password" ]; then export SSH_ASKPASS=/x11/askpass.sh SSH_ASKPASS_REQUIRE=force; fi
load_key key
remote='umask 077; mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && cd ~/.ssh || exit 1
grep -v " '$(get mark)'$" authorized_keys > .adminhub.tmp; cat >> .adminhub.tmp && cat .adminhub.tmp > authorized_keys || exit 1
rm -f .adminhub.tmp; chmod 600 authorized_keys; if command -v restorecon >/dev/null 2>&1; then restorecon -R ~/.ssh; fi; echo ADMINHUB_OK'
out=$(get pubkey | ssh "${OPTS[@]}" -T -l "$user" -- "$host" "$remote" 2>&1)
if [[ $out != *ADMINHUB_OK* ]]; then echo "$out" | tail -4; echo "ERROR: No se pudo instalar la clave. Revisá el usuario y la contraseña guardada."; exit 1; fi
unset SSH_ASKPASS SSH_ASKPASS_REQUIRE SSH_AUTH_SOCK
out=$(ssh "${OPTS[@]}" -T -i "$C/newkey" -o IdentitiesOnly=yes -o BatchMode=yes -o PreferredAuthentications=publickey -l "$user" -- "$host" 'echo ADMINHUB_OK' 2>&1 </dev/null)
rm -rf "$C"
[[ $out == *ADMINHUB_OK* ]] || { echo "$out" | tail -4; echo "ERROR: La clave se copió, pero el servidor no la acepta. Revisá que permita PubkeyAuthentication."; exit 1; }
echo "INSTALADA"
