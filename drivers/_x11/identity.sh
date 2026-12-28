#!/bin/bash
# Averigua con qué identidad se presenta un servidor SSH. No inicia sesión: acá no llega ninguna contraseña.
. /x11/common.sh
prepare
host=$(get host); user=$(get username)
ssh_options
# El mismo orden de preferencia que guacd: así se obtiene la clave que va a ver la terminal clásica.
ORDEN=ecdsa-sha2-nistp256,ecdsa-sha2-nistp384,ecdsa-sha2-nistp521,ssh-ed25519,rsa-sha2-512,rsa-sha2-256,ssh-rsa
probar() { # opciones: ssh usa la primera que recibe de cada una
  local out
  out=$(timeout 25 ssh -v -T "$@" -o BatchMode=yes -o PreferredAuthentications=none -o HashKnownHosts=no \
    -o KexAlgorithms=+diffie-hellman-group14-sha1,diffie-hellman-group-exchange-sha1,diffie-hellman-group1-sha1 \
    -o Ciphers=+aes128-cbc,aes256-cbc,3des-cbc "${OPTS[@]}" -l "${user:-adminhub}" -- "$host" exit 2>&1 </dev/null)
  # Recién en este punto el servidor demostró que la clave es suya.
  [[ $out == *"SSH2_MSG_NEWKEYS received"* ]] && return
  grep -v '^debug\|^OpenSSH' <<<"$out"
  exit 1
}
# Si ya era conocido, primero tiene que ser el mismo.
if [ -s "$C/known_hosts" ]; then probar; rm -f "$KNOWN"; fi
probar -o HostKeyAlgorithms=$ORDEN -o StrictHostKeyChecking=accept-new
rm -rf "$C"
echo IDENTIDAD
