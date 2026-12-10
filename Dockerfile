FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.mjs ./
COPY lib/ lib/
COPY knowledge/sources.json knowledge/
COPY public/ public/
COPY scripts/import-progress.mjs scripts/
USER node
CMD ["node", "server.mjs"]
