# ─── Build Stage ──────────────────────────────────────────
FROM node:20-alpine AS builder

RUN apk add --no-cache openssl # Prisma engines need it

WORKDIR /app

COPY package*.json ./
COPY prisma ./prisma/

RUN npm ci

COPY . .

RUN npx prisma generate
RUN npm run build

# ─── Migrations (needs the Prisma CLI, a dev dependency) ─
FROM builder AS migrate
CMD ["npx", "prisma", "migrate", "deploy"]

# ─── Runtime dependencies only ───────────────────────────
FROM builder AS pruned
RUN npm prune --omit=dev

# ─── Production Stage ────────────────────────────────────
FROM node:20-alpine AS production

RUN apk add --no-cache openssl # Prisma engines need it

WORKDIR /app

ENV NODE_ENV=production

RUN addgroup -g 1001 -S appgroup && \
    adduser -S appuser -u 1001 -G appgroup

COPY --from=builder /app/dist ./dist
COPY --from=pruned /app/node_modules ./node_modules
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/prisma ./prisma

# Identity documents; a volume mounted here inherits this ownership.
RUN mkdir -p /app/uploads && chown appuser:appgroup /app/uploads && chmod 700 /app/uploads

USER appuser

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/health/live || exit 1

CMD ["node", "dist/main"]
