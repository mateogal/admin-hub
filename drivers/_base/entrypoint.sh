#!/bin/bash
# Arranque común: cierra el contenedor a la red del cliente y lanza el plugin.
set -euo pipefail

for ipt in iptables ip6tables; do
  $ipt -P INPUT DROP 2>/dev/null || { [ $ipt = ip6tables ] && continue; echo "No se pudo activar el firewall"; exit 1; }
  $ipt -P FORWARD DROP
  $ipt -A INPUT -i lo -j ACCEPT
  $ipt -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
done
# Solo el Hub puede hablar con guacd (4822) y con el relé (4823); nunca la red remota.
iptables -A INPUT -i eth0 -s "$HUB_IP" -p tcp --dport 4822:4823 -j ACCEPT

# Al reconectar se reinicia este contenedor: el DNS del cliente no sirve para encontrar el servidor de la VPN.
if [ -e /hub/resolv.conf ]; then cat /hub/resolv.conf > /etc/resolv.conf; else cp /etc/resolv.conf /hub/resolv.conf; fi

find /run -xdev \( -type f -o -type s -o -type p \) -delete   # restos del arranque anterior
mkdir -p -m 700 /run/hub /run/hub/secret
if [ -d /hub/cfg ]; then
  cp -r /hub/cfg /run/hub/cfg      # /run/hub es tmpfs: los secretos quedan solo en memoria
  rm -rf /hub/cfg
fi
socat TCP4-LISTEN:4823,fork,reuseaddr,max-children=100 EXEC:/hub/relay.sh &

# Con el túnel activo, las credenciales ya no hacen falta: se borran también de la memoria del contenedor.
if [ -x /driver/status ]; then
  (while sleep 1; do /driver/status >/dev/null 2>&1 && { rm -rf /run/hub/cfg /run/hub/secret; break; }; done) &
fi
exec /driver/connect
