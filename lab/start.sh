#!/bin/bash
# ROLE=wireguard|l2tp  NAME="Empresa A"  COLOR=#hex
set -eu
ip addr add 192.168.1.10/32 dev lo
cat > /home/tecnico/.xsession <<X
export LANG=C.UTF-8
xsetroot -solid '$COLOR'
openbox &
exec xterm -u8 -fa Monospace -fs 26 -geometry 34x9+80+80 -T '$NAME' -e bash -c 'echo; echo "  $NAME"; echo "  192.168.1.10"; echo; exec bash'
X
chmod +x /home/tecnico/.xsession; chown tecnico: /home/tecnico/.xsession
/usr/sbin/sshd
/usr/sbin/xrdp-sesman; /usr/sbin/xrdp
su tecnico -c 'mkdir -p ~/.vnc; echo labvnc12 | tigervncpasswd -f > ~/.vnc/p; chmod 600 ~/.vnc/p
  Xvnc :5 -rfbport 5900 -localhost=0 -geometry 1100x700 -rfbauth ~/.vnc/p >/tmp/vnc.log 2>&1 &
  sleep 1; DISPLAY=:5 nohup sh ~/.xsession >/dev/null 2>&1 &'
if [ "$ROLE" = wireguard ]; then
  umask 077
  s=$(wg genkey); c=$(wg genkey)
  printf '[Interface]\nPrivateKey=%s\nListenPort=51820\n[Peer]\nPublicKey=%s\nAllowedIPs=10.88.0.2/32\n' "$s" "$(wg pubkey <<<"$c")" > /tmp/wg.conf
  ip link add wg0 type wireguard; wg setconf wg0 /tmp/wg.conf; ip addr add 10.88.0.1/24 dev wg0; ip link set wg0 up
  printf '[Interface]\nPrivateKey = %s\nAddress = 10.88.0.2/32\n\n[Peer]\nPublicKey = %s\nEndpoint = ENDPOINT:51820\nAllowedIPs = 192.168.1.0/24\n' "$c" "$(wg pubkey <<<"$s")" > /client.conf
  exec sleep infinity
fi
cat > /etc/ipsec.conf <<C
conn l2tp
  keyexchange=ikev1
  authby=secret
  type=transport
  left=%any
  leftprotoport=17/1701
  right=%any
  rightprotoport=17/%any
  auto=add
C
echo ': PSK "lab-psk"' > /etc/ipsec.secrets
printf '[lns default]\nip range = 10.99.0.10-10.99.0.20\nlocal ip = 10.99.0.1\nrequire chap = yes\nrefuse pap = yes\nname = lab\npppoptfile = /etc/ppp/lab.opt\nlength bit = yes\n' > /etc/xl2tpd/lab.conf
printf 'require-mschap-v2\nauth\nname lab\nnoccp\nmtu 1280\nmru 1280\n' > /etc/ppp/lab.opt
echo 'tecnico * "lab \"vpn\" 1" *' > /etc/ppp/chap-secrets
mkdir -p /run/xl2tpd
xl2tpd -D -c /etc/xl2tpd/lab.conf &
exec ipsec start --nofork
