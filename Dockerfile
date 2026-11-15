FROM node:24-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:24-alpine AS base-runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY src/db/migrations ./dist/db/migrations

USER node
EXPOSE 3000

# An explicit target prevents launch containers from inheriting the demo seed.
FROM base-runtime AS free-runtime
ENTRYPOINT ["node", "dist/runtime/free-server.js"]
CMD []

FROM base-runtime AS free-worker
ENTRYPOINT ["node", "dist/runtime/free-worker-server.js"]
CMD []

FROM base-runtime AS runtime
CMD ["sh", "-c", "node dist/db/migrate.js && node dist/db/seed.js && node dist/server.js"]
