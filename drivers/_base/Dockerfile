FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      bash iproute2 iptables iputils-ping kmod procps ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY entrypoint.sh lib.sh /hub/
RUN chmod 755 /hub/entrypoint.sh
ENTRYPOINT ["/hub/entrypoint.sh"]
