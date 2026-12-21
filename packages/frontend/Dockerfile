FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
COPY packages/frontend/package.json packages/frontend/
RUN npm install --workspace=@ifcoin/frontend

COPY packages/frontend packages/frontend
RUN npm --workspace=@ifcoin/frontend run build

FROM nginx:alpine AS runner
COPY --from=builder /app/packages/frontend/dist /usr/share/nginx/html
COPY packages/frontend/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
