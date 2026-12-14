# syntax=docker/dockerfile:1

# Full "nginx:1.27-alpine" ships image-filter/xslt/geoip dynamic modules whose
# libraries alone push the unpacked image to 73.5 MB. The official slim variant
# of the same 1.27/alpine release keeps the core modules this shell needs and
# leaves room for the 60 MB budget. Override with --build-arg NGINX_IMAGE=nginx:1.27-alpine.
ARG NGINX_IMAGE=nginx:1.27-alpine-slim

FROM node:20-alpine AS build
WORKDIR /app
ENV CI=true
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
COPY scripts ./scripts
ARG APP_VERSION=1.0.0
ARG BUILD_TIME=unknown
RUN APP_VERSION="$APP_VERSION" BUILD_TIME="$BUILD_TIME" npm run build \
 && node scripts/check-bundle-size.mjs --limit-kb 350

FROM ${NGINX_IMAGE} AS runtime

ARG APP_VERSION=1.0.0
ARG BUILD_TIME=unknown
LABEL org.opencontainers.image.title="membership-workbench-shell" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.created="${BUILD_TIME}"

ENV APP_API_BASE="" \
    APP_BASE_PATH="/" \
    APP_IDLE_TIMEOUT_MINUTES="30" \
    APP_TELEMETRY_ENABLED="false"

# The stock nginx user is uid/gid 101. Runtime files (config.js, generated nginx
# snippets, pid and temp paths) live in directories owned by that user so the
# container never needs root.
RUN rm -f /etc/nginx/conf.d/default.conf \
 && mkdir -p /var/cache/nginx/client_temp /var/cache/nginx/proxy_temp \
      /var/cache/nginx/fastcgi_temp /var/cache/nginx/uwsgi_temp /var/cache/nginx/scgi_temp

COPY --from=build /app/dist /usr/share/nginx/html
COPY deploy/nginx.conf /etc/nginx/nginx.conf
COPY deploy/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN chmod 0755 /usr/local/bin/docker-entrypoint.sh \
 && chown -R 101:101 /usr/share/nginx/html /etc/nginx/conf.d /var/cache/nginx

USER 101:101
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
