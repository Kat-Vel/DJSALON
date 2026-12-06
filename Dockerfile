FROM node:22-bookworm-slim AS node-builder

WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
RUN npm ci

COPY server ./server
RUN npm run build && npm prune --omit=dev

FROM php:8.3-fpm-bookworm

RUN apt-get update \
  && apt-get install -y --no-install-recommends nginx gettext-base \
  && docker-php-ext-install pdo_mysql \
  && rm -rf /var/lib/apt/lists/* \
  && rm -f /etc/nginx/sites-enabled/default /etc/nginx/conf.d/default.conf

COPY --from=node-builder /usr/local/bin/node /usr/local/bin/node

RUN printf "[www]\nclear_env = no\nlisten = 127.0.0.1:9000\n" > /usr/local/etc/php-fpm.d/zz-render.conf

WORKDIR /app

COPY --from=node-builder /app/node_modules ./node_modules
COPY --from=node-builder /app/dist ./dist
COPY package.json ./
COPY index.php login.php register.php php-config.php ./
COPY auth.js script.js register.js style.css eng.traineddata ./
COPY database ./database
COPY image ./image
COPY uploads ./uploads
COPY docker/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY docker/entrypoint.sh /app/docker/entrypoint.sh

RUN sed -i 's/\r$//' /app/docker/entrypoint.sh \
  && chmod +x /app/docker/entrypoint.sh \
  && mkdir -p /app/uploads/receipts /app/uploads/services

EXPOSE 10000

CMD ["/app/docker/entrypoint.sh"]
