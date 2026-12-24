# Compartido por la consola web, la nativa y la instalación de claves.
umask 077
C=/run/hub/cfg
KNOWN=$HOME/known_hosts   # solo claves públicas: el Hub lo lee para recordar cada servidor
get() { cat "$C/$1" 2>/dev/null || true; }

# Mueve los secretos del disco del contenedor a memoria.
prepare() {
  cp -r ~/cfg "$C" && rm -rf ~/cfg
  if [ -s "$C/known_hosts" ]; then cp "$C/known_hosts" "$KNOWN"; fi
}

# Opciones de ssh. Si el servidor ya es conocido, una huella distinta corta la conexión.
ssh_options() {
  local strict=accept-new
  if [ -s "$C/known_hosts" ]; then strict=yes; fi
  OPTS=(-p "$(get port)" -o StrictHostKeyChecking=$strict -o UserKnownHostsFile="$KNOWN"
    -o ServerAliveInterval=30 -o ConnectTimeout=15
    # Servidores antiguos: se agregan al final, solo se usan si no hay nada mejor.
    -o HostKeyAlgorithms=+ssh-rsa -o PubkeyAcceptedAlgorithms=+ssh-rsa
    -o KexAlgorithms=+diffie-hellman-group14-sha1)
}

# La clave pasa a un agente, que firma pero no la entrega, y se borra el archivo.
load_key() {
  [ -s "$C/$1" ] || return 0
  eval "$(ssh-agent -s)" >/dev/null
  ssh-add -q "$C/$1" </dev/null
  rm -f "$C/$1"
}
