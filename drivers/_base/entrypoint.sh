#!/bin/bash
# Arranque común: cierra el contenedor a la red del cliente y lanza el plugin.
set -euo pipefail

for ipt in iptables ip6tables; do
  $ipt -P INPUT DROP 2>/dev/null || { [ $ipt = ip6tables ] && continue; echo "No se pudo activar el firewall"; exit 1; }
  $ipt -P FORWARD DROP
  $ipt -A INPUT -i lo -j ACCEPT
  $ipt -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
done
# Solo el Hub puede hablar con guacd (4822); nunca la red remota.
iptables -A INPUT -i eth0 -s "$HUB_IP" -p tcp --dport 4822 -j ACCEPT

mkdir -p -m 700 /run/hub
if [ -d /hub/cfg ]; then
  cp -r /hub/cfg /run/hub/cfg      # /run/hub es tmpfs: los secretos quedan solo en memoria
  rm -rf /hub/cfg
fi
exec /driver/connect
