FROM adminhub/driver-base
COPY connect /driver/connect
RUN chmod 755 /driver/connect
HEALTHCHECK --interval=30s --start-period=10s --start-interval=1s CMD true
