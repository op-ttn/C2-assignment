# syntax=docker/dockerfile:1
FROM node:22.22.0-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts ./scripts
COPY eval ./eval
RUN npm run build

FROM node:22.22.0-slim AS runtime
ENV NODE_ENV=production \
    MODEL_CACHE_DIR=/app/.cache/transformers
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY db ./db
COPY data ./data
# Pre-download the local reranker model so the running container needs no internet for it.
RUN node dist/scripts/download-models.js \
    && mkdir -p /keys \
    && chown -R node:node /app /keys
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=120s --retries=10 \
  CMD node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "node dist/scripts/bootstrap.js && exec node dist/src/server.js"]
