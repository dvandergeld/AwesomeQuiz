# syntax=docker/dockerfile:1

# ---- dependencies ----
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# ---- runtime ----
FROM node:22-alpine

ARG VERSION=dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="AwesomeQuiz" \
      org.opencontainers.image.description="Realtime multiplayer quiz app: admin backend, presenter mode and mobile play in one container." \
      org.opencontainers.image.source="https://github.com/dvandergeld/AwesomeQuiz" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data

WORKDIR /app

# Latest OS security patches, tini as init, and no npm/yarn/corepack at runtime (smaller attack surface).
RUN apk upgrade --no-cache \
 && apk add --no-cache tini \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg \
 && mkdir -p /data \
 && chown node:node /data

# Application files are owned by root and read-only for the app user.
COPY --from=deps --chown=root:root /app/node_modules ./node_modules
COPY --chown=root:root package.json ./
COPY --chown=root:root src ./src
COPY --chown=root:root public ./public
COPY --chown=root:root tools ./tools

# The version is stored as a file inside the image, not as an environment variable: tools such as
# Portainer copy a container's environment when recreating it, which would keep an old version number.
RUN printf '{"version":"%s","revision":"%s"}\n' "$VERSION" "$REVISION" > /app/build-info.json

USER node
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
