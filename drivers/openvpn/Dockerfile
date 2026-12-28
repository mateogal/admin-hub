FROM adminhub/driver-base
RUN apt-get update && apt-get install -y --no-install-recommends openvpn && rm -rf /var/lib/apt/lists/*
COPY connect status dns /driver/
RUN chmod 755 /driver/*
HEALTHCHECK --interval=5s --start-period=180s --start-interval=1s --retries=3 CMD /driver/status
