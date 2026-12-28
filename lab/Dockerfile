# Servidor simulado de un cliente: VPN + escritorio en 192.168.1.10. Solo para pruebas locales.
FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      wireguard-tools openvpn strongswan-starter strongswan-charon libstrongswan-standard-plugins libcharon-extauth-plugins libcharon-extra-plugins xl2tpd ppp \
      xrdp xorgxrdp tigervnc-standalone-server tigervnc-tools openbox xterm x11-xserver-utils openssh-server fuse3 openssl python3 \
      iproute2 iptables procps dbus-x11 xauth x11-apps login libkrb5-3 \
    && cd /tmp && apt-get download inetutils-telnetd && dpkg -x inetutils-telnetd*.deb x && cp x/usr/sbin/telnetd /usr/sbin/ && rm -rf /tmp/* /var/lib/apt/lists/*
RUN useradd -m -s /bin/bash tecnico && echo 'tecnico:lab-tecnico' | chpasswd && mkdir -p /run/sshd
COPY start.sh telnet.py /
CMD ["bash", "/start.sh"]
