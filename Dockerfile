# Node 26 breaks cbor 8.1.0 (through nofilter 3.1.0). Stay on the Node 24 LTS line.
FROM node:24.24.0-alpine3.24@sha256:0a86784c21bbebb1d901d01fcfb06659da580c0d7e81a712d93e4fa2fb3a89f0 AS base

# Apply Alpine security fixes published since the pinned Node image was built.
RUN apk upgrade --no-cache

FROM base AS build
WORKDIR /app

# The client has a public GitHub dependency; Git is needed only while building.
RUN apk add --no-cache git \
    && git config --global url."https://github.com/".insteadOf "ssh://git@github.com/"
COPY package.json package-lock.json ./
COPY client/package.json ./client/package.json
COPY server/package.json ./server/package.json
RUN npm ci --no-audit --no-fund

COPY client ./client
COPY server ./server

# Vite embeds this public setting in the client bundle. CI can override it.
ARG VITE_MFX_NEIGHBORHOOD_ID=1
ENV VITE_MFX_NEIGHBORHOOD_ID=${VITE_MFX_NEIGHBORHOOD_ID}
RUN npm run build --workspaces

FROM base AS production-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json ./client/package.json
COPY server/package.json ./server/package.json
# TypeORM's optional ts-node peer is unnecessary for compiled JavaScript.
RUN npm ci --omit=dev --omit=optional --workspace=server --include-workspace-root=false --ignore-scripts --no-audit --no-fund \
    && mkdir -p server/node_modules

FROM base AS runtime

# npm, Corepack and Yarn are build tools, not part of the running application.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg

ENV NODE_ENV=production

WORKDIR /app/server
# Nest loads these non-secret defaults after a deployment's mounted .env.
# Docker ENV would override that file instead of supplying fallback values.
RUN printf '%s\n' 'APP_ENV=production' 'APP_STATIC_ROOT=/app/client/dist' > .env.defaults
COPY --from=production-deps /app/node_modules /app/node_modules
COPY --from=production-deps /app/server/node_modules ./node_modules
COPY --from=build /app/server/dist ./dist
# Swagger reads the application version from this manifest at runtime.
COPY server/package.json ./package.json
COPY --from=build /app/client/dist /app/client/dist

# Keep application files root-owned so the runtime user cannot modify them.
USER node
EXPOSE 3000
CMD ["node", "dist/main"]
