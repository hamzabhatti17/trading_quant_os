FROM node:20-alpine AS deps
RUN apk add --no-cache libc6-compat
RUN npm install -g pnpm
WORKDIR /app

COPY tsconfig.base.json /tsconfig.base.json
COPY turbo.json /turbo.json
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ /packages/
COPY packages/ ./packages/

RUN pnpm install --no-frozen-lockfile

FROM deps AS builder
WORKDIR /app
COPY . .
RUN pnpm build && pnpm prune --prod

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nodejs
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
USER nodejs
EXPOSE 3001
CMD ["node", "dist/server.js"]
