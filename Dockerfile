FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.mjs HOSTING.md RELEASE.md MINNA_RECOVERY.md SOURCES.md TESTING.md Caddyfile.sqlite-lan ./
COPY lib/ lib/
COPY knowledge/ knowledge/
COPY public/ public/
COPY scripts/ scripts/
RUN node scripts/build.mjs /release

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /release/ ./
COPY --from=build /app/scripts/import-progress.mjs ./scripts/import-progress.mjs
USER node
CMD ["node", "server.mjs"]
