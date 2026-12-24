FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run check && npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
# ssh-keygen: genera las claves SSH dentro del Hub
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends openssh-client && rm -rf /var/lib/apt/lists/*
# NODE_BASE: la etiqueta de FROM, para saber si hay una versión nueva
ENV NODE_ENV=production NODE_BASE=24-bookworm-slim
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY server ./server
EXPOSE 8420
HEALTHCHECK --interval=30s --start-period=10s --start-interval=1s \
  CMD node -e "fetch('http://127.0.0.1:8420/api/session').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Sin SIGUSR1 no se puede activar el depurador para leer la memoria del proceso.
CMD ["node", "--disable-sigusr1", "server/index.ts"]
