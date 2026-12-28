#!/bin/bash
# ROLE=wireguard|l2tp|fortinet|openvpn  NAME="Empresa A"  COLOR=#hex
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
mkdir -p /srv/web; echo "<title>$NAME</title><h1>Panel de $NAME</h1>$(printf '%0500d' 0 | sed 's/.*/<!--&-->/')" > /srv/web/index.html
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=panel -keyout /srv/k.pem -out /srv/c.pem 2>/dev/null
python3 -m http.server 80 -d /srv/web >/dev/null 2>&1 &
python3 -c "import http.server as h,ssl,functools as f;s=h.ThreadingHTTPServer(('',443),f.partial(h.SimpleHTTPRequestHandler,directory='/srv/web'));c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);c.load_cert_chain('/srv/c.pem','/srv/k.pem');s.socket=c.wrap_socket(s.socket,server_side=True);s.serve_forever()" >/dev/null 2>&1 &
/usr/sbin/xrdp-sesman; /usr/sbin/xrdp
python3 /telnet.py >/tmp/telnet.log 2>&1 &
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
if [ "$ROLE" = openvpn ]; then
  mkdir -p /ovpn && cd /ovpn
  ca() { openssl req -x509 -newkey rsa:2048 -nodes -days 30 -$2 -subj "/CN=CA $1" -keyout $1-ca.key -out $1-ca.crt 2>/dev/null; }
  cert() { # autoridad, nombre, uso, resumen
    openssl req -newkey rsa:2048 -nodes -subj "/CN=$2" -keyout $2.key -out $2.csr 2>/dev/null
    openssl x509 -req -in $2.csr -CA $1-ca.crt -CAkey $1-ca.key -CAcreateserial -days 30 -$4 -extfile <(printf "extendedKeyUsage=$3\n$5") -out $2.crt 2>/dev/null
  }
  ca nuevo sha256; cert nuevo servidor serverAuth sha256 keyUsage=digitalSignature,keyEncipherment; cert nuevo tecnico clientAuth sha256 keyUsage=digitalSignature
  ca viejo sha1; cert viejo servidor-viejo serverAuth sha1 ''; cert viejo tecnico-viejo clientAuth sha1 ''
  openssl rsa -aes256 -passout pass:'clave del archivo' -in tecnico-viejo.key -out tecnico-viejo.enc 2>/dev/null
  openvpn --genkey tls-crypt tc.key; openvpn --genkey secret ta.key
  # Acepta la contraseña sola, con el código pegado o con el código aparte (static-challenge).
  cat > entra.sh <<'C'
#!/bin/bash
{ read -r u; read -r p; } < "$1"
[ "$u" = tecnico ] || exit 1
case $p in 'lab ovpn 1'|'lab ovpn 1654321'|"SCRV1:$(printf 'lab ovpn 1' | base64 -w0):$(printf 654321 | base64 -w0)") echo "$p" >> /tmp/entradas ;; *) exit 1 ;; esac
C
  chmod 755 entra.sh
  cat > nuevo.conf <<C
dev tun
topology subnet
server 10.66.0.0 255.255.255.0
proto udp
ca nuevo-ca.crt
cert servidor.crt
key servidor.key
dh none
tls-crypt tc.key
keepalive 2 8
script-security 2
auth-user-pass-verify /ovpn/entra.sh via-file
push "route 192.168.1.0 255.255.255.0"
push "dhcp-option DNS 10.66.0.1"
push "dhcp-option DOMAIN lab"
push "ifconfig-ipv6 fd00::2/64 fd00::1"
C
  # Como los de hace diez años: TLS 1.0, SHA-1, Blowfish, compresión y todo el tráfico por la VPN.
  cat > viejo.conf <<C
dev tun
topology net30
server 10.67.0.0 255.255.255.0
proto tcp-server
port 1195
ca viejo-ca.crt
cert servidor-viejo.crt
key servidor-viejo.key
dh none
tls-auth ta.key 0
keepalive 5 20
allow-compression yes
comp-lzo yes
cipher BF-CBC
data-ciphers BF-CBC
data-ciphers-fallback BF-CBC
providers legacy default
tls-version-min 1.0
tls-version-max 1.0
tls-cert-profile insecure
tls-cipher DEFAULT:@SECLEVEL=0
push "redirect-gateway def1"
C
  bloque() { printf '<%s>\n%s\n</%s>\n' "$1" "$(cat "$2")" "$1"; }
  { printf 'client\ndev tun\nproto udp\nremote ENDPOINT 1194\nauth-user-pass\nremote-cert-tls server\nauth-nocache\n'
    bloque ca nuevo-ca.crt; bloque cert tecnico.crt; bloque key tecnico.key; bloque tls-crypt tc.key; } > /client.ovpn
  { printf 'client\ndev tun\nproto tcp\nremote ENDPOINT 1195\nns-cert-type server\ncomp-lzo\ntls-auth ta.key 1\n'
    bloque ca viejo-ca.crt; bloque cert tecnico-viejo.crt; bloque key tecnico-viejo.enc; bloque tls-auth ta.key; } > /viejo.ovpn
  openvpn --config viejo.conf > /tmp/viejo.log 2>&1 &
  # `touch /ovpn/pausa` lo deja caído hasta que se borre.
  while sleep 0.2; do [ -e pausa ] || openvpn --config nuevo.conf >> /tmp/nuevo.log 2>&1 || true; done
fi
if [ "$ROLE" = fortinet ]; then
  # Como un FortiGate: PSK + EAP en IKEv2; Aggressive + XAuth, Peer ID y otros grupos DH en IKEv1.
  ip addr add 10.77.0.1/32 dev lo
  cat > /etc/ipsec.conf <<C
conn %default
  left=%any
  leftid=@fortigate
  leftauth=psk
  leftsubnet=0.0.0.0/0
  right=%any
  rightsourceip=10.77.0.10-10.77.0.20
  rightdns=10.77.0.1
  auto=add
conn v2
  keyexchange=ikev2
  rightauth=eap-mschapv2
  eap_identity=%identity
  ike=aes256-sha256-ecp521!
  esp=aes256-sha256-ecp521!
conn v1
  keyexchange=ikev1
  aggressive=yes
  rightid=@soporte
  rightauth=psk
  rightauth2=xauth
  ike=aes128-sha256-modp1536!
  esp=aes128-sha1-modp2048!
C
  printf ': PSK "lab-psk"\ntecnico : EAP "lab ipsec 1"\nsoporte1 : XAUTH "lab-tecnico654321"\n' > /etc/ipsec.secrets
  printf 'charon {\n  i_dont_care_about_security_and_use_aggressive_mode_psk = yes\n}\n' > /etc/strongswan.d/lab.conf
  exec ipsec start --nofork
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
