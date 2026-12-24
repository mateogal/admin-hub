#!/bin/bash
# Transferencia de archivos: habla SFTP por la entrada y la salida del contenedor. El protocolo lo maneja el Hub.
. /x11/common.sh
prepare
host=$(get host); user=$(get username)
ssh_options
export SSH_ASKPASS=/x11/askpass.sh SSH_ASKPASS_REQUIRE=force
load_key key
# Descarta lo que haya llegado antes del aviso del Hub. `read` no consume nada de lo que sigue.
while IFS= read -r l && [[ $l != *ADMINHUB-INICIO ]]; do :; done 2>/dev/null
ssh "${OPTS[@]}" -T -l "$user" -o PermitLocalCommand=yes -o LocalCommand="rm -rf $C" -s -- "$host" sftp
code=$?
rm -rf "$C"
exit $code
