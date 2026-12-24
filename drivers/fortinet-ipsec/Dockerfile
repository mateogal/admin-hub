FROM adminhub/driver-base
RUN apt-get update && apt-get install -y --no-install-recommends \
      strongswan-charon strongswan-swanctl libcharon-extauth-plugins libcharon-extra-plugins \
    && rm -rf /var/lib/apt/lists/*
COPY strongswan.conf /etc/strongswan.conf
COPY connect status dns /driver/
RUN chmod 755 /driver/*
HEALTHCHECK --interval=5s --start-period=60s --start-interval=1s --retries=3 CMD /driver/status
