#!/bin/bash
# El Hub escribe "equipo puerto" y a partir de ahí la conexión sigue por la VPN.
read -r -t 10 host port || exit 1
[[ $host =~ ^[A-Za-z0-9._-]+$ && $port =~ ^[0-9]{1,5}$ ]] || exit 1
ip=$(getent ahostsv4 "$host" | awk 'NR==1{print $1}')
# Con el navegador, el destino lo elige una página: nunca puede ser guacd, este contenedor ni la red del Hub (198.18.0.0/15).
[[ -n $ip && ! $ip =~ ^(0|127|169\.254|198\.1[89])\. ]] || exit 1
exec socat STDIO "TCP4:$ip:$port,connect-timeout=10,nodelay"
