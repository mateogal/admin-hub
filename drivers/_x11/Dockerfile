# Consola SSH con aplicaciones gráficas: una pantalla virtual, una terminal y ssh -Y.
FROM debian:trixie-slim
# Identifica las imágenes del Hub, también las intermedias, para poder limpiarlas.
LABEL adminhub.hash=""
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends \
      tigervnc-standalone-server openbox xterm openssh-client inetutils-telnet xauth x11-utils x11-xserver-utils fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -u 1000 -m hub \
    && install -d -m 1777 /tmp/.X11-unix
COPY *.sh rc.xml Xresources /x11/
RUN chmod 755 /x11/*.sh
USER hub
ENV LANG=C.UTF-8 HOME=/home/hub
CMD ["/x11/start.sh"]
