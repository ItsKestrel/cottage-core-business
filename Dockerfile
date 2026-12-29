# Debian (glibc) is used because argon2 ships prebuilt glibc binaries.
# better-sqlite3 compiles from source, so the build stage needs a C++ toolchain
# (it is not copied into the final image).
FROM node:24-bookworm-slim AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
# sql.js is only for tests, but npm keeps it because drizzle-orm can use it.
RUN npm ci && npm run build && npm prune --omit=dev \
 && rm -rf node_modules/sql.js node_modules/@types/sql.js

FROM node:24-bookworm-slim
LABEL org.opencontainers.image.title="Cottage Core Business" \
      org.opencontainers.image.source="https://github.com/itskestrel/cottage-core-business" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=3000 BODY_SIZE_LIMIT=12M
COPY --from=build /app/build ./build
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/drizzle ./drizzle
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","build"]
