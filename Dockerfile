# ---- Stage 1: build ----
FROM node:22-alpine AS build
WORKDIR /app

# Кешируем зависимости отдельным слоем
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# Собираем production-версию; output-path фиксируем, чтобы не зависеть от angular.json
RUN npm run build -- --output-path=dist

# ---- Stage 2: serve ----
FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
