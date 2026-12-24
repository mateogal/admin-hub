#!/bin/bash
C=/run/hub/cfg
get() { cat "$C/$1" 2>/dev/null; }
host=$(get host); user=$(get username)
while :; do
  [ -n "$user" ] || read -rp "Usuario para $host: " user
  args=(-Y -p "$(get port)" -l "$user"
    -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=/run/hub/known_hosts
    -o ServerAliveInterval=30 -o ConnectTimeout=15
    # Servidores antiguos: se agregan al final, solo se usan si no hay nada mejor.
    -o HostKeyAlgorithms=+ssh-rsa -o PubkeyAcceptedAlgorithms=+ssh-rsa
    -o KexAlgorithms=+diffie-hellman-group14-sha1)
  [ -s "$C/key" ] && args+=(-i "$C/key" -o IdentitiesOnly=yes)
  [ -s "$C/password" ] && export SSH_ASKPASS=/x11/askpass.sh SSH_ASKPASS_REQUIRE=force
  ssh "${args[@]}" -- "$host"
  # 255 = falló la conexión; cualquier otro código es el cierre normal de la sesión.
  [ $? -eq 255 ] || exit 0
  echo; read -rp "Se cortó la conexión. Enter para reintentar… " _ || exit 0
  touch /run/hub/first
done
