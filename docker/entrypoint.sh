#!/bin/sh
set -eu

export NGINX_PORT="${PORT:-10000}"
export PORT=3000

envsubst '${NGINX_PORT}' < /etc/nginx/templates/default.conf.template > /etc/nginx/conf.d/default.conf

if [ -n "${DB_HOST:-}" ]; then
  if ! node --no-warnings dist/server/initDb.js; then
    echo "Warning: database initialization failed; continuing startup." >&2
  fi
fi

php-fpm -F &
PHP_PID=$!

node --no-warnings dist/server/server.js &
NODE_PID=$!

nginx -g 'daemon off;' &
NGINX_PID=$!

cleanup() {
  kill "$PHP_PID" "$NODE_PID" "$NGINX_PID" 2>/dev/null || true
}
trap cleanup INT TERM

while kill -0 "$PHP_PID" 2>/dev/null \
  && kill -0 "$NODE_PID" 2>/dev/null \
  && kill -0 "$NGINX_PID" 2>/dev/null; do
  sleep 2
done

cleanup
wait "$PHP_PID" 2>/dev/null || true
wait "$NODE_PID" 2>/dev/null || true
wait "$NGINX_PID" 2>/dev/null || true
exit 1
