# syntax=docker/dockerfile:1
# Prod-role API image for Railway (#3320). Build from the repo root: docker build -f services/api/Dockerfile .
# The API keeps the workspace layout instead of `pnpm deploy`: skillPack() and the release tools read files relative
# to the repository root (packages/game-repo-template/src/files.ts), which a flattened deploy directory breaks.
FROM node:24-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
RUN corepack enable
COPY . .
# --ignore-scripts skips the root prepare hook, which needs git; better-sqlite3 is built on its own after the prune.
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@ogm/api..."
RUN pnpm --filter @gm/sdk build && pnpm --filter @ogm/api exec tsc -b
RUN CI=true pnpm install --prod --frozen-lockfile --ignore-scripts --offline --filter "@ogm/api..." \
  && pnpm --filter @ogm/db rebuild better-sqlite3 \
  && rm -rf apps docs prototypes evals

FROM node:24-bookworm-slim
ENV NODE_ENV=production OGM_API_ROLE=prod OGM_LISTEN_HOST=:: PORT=8080 OGM_DATA_DIR=/data OGM_BLOB_ROOT=/data/blobs HOME=/home/node \
  OGM_VAPID_KEY_FILE=/data/ogm-api.vapid.json
WORKDIR /app
COPY --from=build /repo ./
WORKDIR /app/services/api
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Railway mounts its /data volume owned by root, so start as root, hand /data to node, then run the API as node.
CMD ["sh", "-c", "mkdir -p \"$OGM_DATA_DIR\" && chown node:node \"$OGM_DATA_DIR\" && exec setpriv --reuid=node --regid=node --init-groups node dist/main.js"]
