# The image of the hosted app (task F1): the built web app and the server that serves it.
# Built on the server by scripts/deploy.ps1. The data is not in the image: it is the folder /data,
# which deploy/compose.yml binds to /srv/anybrew/data on the server.

# The database library (better-sqlite3) is compiled at install, which needs Python and a C++ compiler.
# They stay in the build stages and do not reach the final image.
FROM node:26-bookworm-slim AS tools
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/

# Stage: build the web app.
FROM tools AS web
RUN npm ci
COPY server server
COPY web web
RUN npm run build

# Stage: only what the server needs to run.
FROM tools AS deps
RUN npm ci --omit=dev --workspace server

# The image itself.
FROM node:26-bookworm-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001 \
    DB_FILE=/data/anybrew.db
WORKDIR /app
COPY --from=deps /app /app
COPY server/src server/src
COPY server/drizzle server/drizzle
COPY server/tsconfig.json server/
COPY --from=web /app/web/dist web/dist

# The data folder belongs to the user the server runs as.
RUN mkdir /data && chown node:node /data
USER node
WORKDIR /app/server
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "--import", "tsx", "src/server.ts"]
