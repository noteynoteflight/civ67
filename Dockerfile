FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/content/package.json packages/content/
COPY packages/protocol/package.json packages/protocol/
COPY packages/rules/package.json packages/rules/
COPY packages/bots/package.json packages/bots/
COPY apps/server/package.json apps/server/
COPY apps/client/package.json apps/client/

RUN npm ci

COPY packages ./packages
COPY apps ./apps
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/content/package.json packages/content/
COPY packages/protocol/package.json packages/protocol/
COPY packages/rules/package.json packages/rules/
COPY packages/bots/package.json packages/bots/
COPY apps/server/package.json apps/server/
COPY apps/client/package.json apps/client/

RUN npm ci --omit=dev

COPY --from=build /app/packages/content/dist ./packages/content/dist
COPY --from=build /app/packages/protocol/dist ./packages/protocol/dist
COPY --from=build /app/packages/rules/dist ./packages/rules/dist
COPY --from=build /app/packages/bots/dist ./packages/bots/dist
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/client/dist ./apps/client/dist

EXPOSE 3180
CMD ["node", "apps/server/dist/index.js"]
