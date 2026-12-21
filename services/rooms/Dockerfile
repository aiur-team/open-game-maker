# syntax=docker/dockerfile:1
# Rooms relay image for Railway (#3320). Build from the repo root: docker build -f services/rooms/Dockerfile .
FROM node:24-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY . .
# --ignore-scripts skips the root prepare hook, which needs git; rooms has no native modules.
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@ogm/rooms..."
RUN pnpm --filter "@ogm/rooms..." run build
RUN pnpm --filter @ogm/rooms deploy --prod --legacy --ignore-scripts /out

FROM node:24-bookworm-slim
ENV NODE_ENV=production OGM_LISTEN_HOST=:: PORT=8080
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]
