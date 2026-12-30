FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# prebuild subsets the svg-cards deck into public/deck.svg, then vite builds.
RUN npm run build

FROM nginx:1.27-alpine
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist/index.html /app/dist/manifest.webmanifest /usr/share/app-blank/
# L'image nginx exécute ce qu'elle trouve là avant de démarrer.
COPY docker/40-app-name.sh /docker-entrypoint.d/40-app-name.sh
RUN chmod -R a+rX /usr/share/nginx/html && chmod +x /docker-entrypoint.d/40-app-name.sh
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://localhost/ || exit 1
