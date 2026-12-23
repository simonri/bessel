FROM nginxinc/nginx-unprivileged:1.29-alpine

# Static files from CI build output (context = apps/web/dist/client)
COPY . /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=1s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:3000/ || exit 1

EXPOSE 3000
