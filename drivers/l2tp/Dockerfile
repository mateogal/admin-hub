FROM adminhub/driver-base
RUN apt-get update && apt-get install -y --no-install-recommends \
      strongswan-starter strongswan-charon libstrongswan-standard-plugins xl2tpd ppp \
    && rm -rf /var/lib/apt/lists/*
COPY connect status /driver/
RUN chmod 755 /driver/*
HEALTHCHECK --interval=5s --start-period=60s --start-interval=1s --retries=3 CMD /driver/status
