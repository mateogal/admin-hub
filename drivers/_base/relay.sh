#!/bin/bash
# El Hub escribe "equipo puerto" y a partir de ahí la conexión sigue por la VPN.
read -r -t 10 host port || exit 1
[[ $host =~ ^[A-Za-z0-9._-]+$ && $port =~ ^[0-9]{1,5}$ ]] || exit 1
exec socat STDIO "TCP4:$host:$port,connect-timeout=10,nodelay"
