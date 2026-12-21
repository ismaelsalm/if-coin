FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
COPY packages/backend/package.json packages/backend/
RUN npm install --workspace=@ifcoin/backend

COPY packages/backend packages/backend
RUN npm --workspace=@ifcoin/backend run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/backend/package.json ./packages/backend/
COPY --from=builder /app/packages/backend/dist ./packages/backend/dist
COPY --from=builder /app/packages/backend/drizzle ./packages/backend/drizzle

WORKDIR /app/packages/backend
EXPOSE 3001
CMD ["node", "dist/server.js"]
