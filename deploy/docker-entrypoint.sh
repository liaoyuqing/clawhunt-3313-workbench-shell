#!/bin/sh
# Generates runtime configuration from a fixed environment whitelist, then
# starts the container command (nginx by default). Runs as the non-root nginx
# user, so every path it writes is owned by that user in the image.
set -eu

HTML_ROOT="${APP_HTML_ROOT:-/usr/share/nginx/html}"
CONF_DIR="${APP_CONF_DIR:-/etc/nginx/conf.d}"
DEFAULT_IDLE_MINUTES=30
MAX_IDLE_MINUTES=1440

log() {
    printf '[entrypoint] %s\n' "$*"
}

valid_api_base() {
    printf '%s' "$1" | grep -Eq '^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~:/?#@!+,=%&()-]*)?$'
}

valid_upstream() {
    printf '%s' "$1" | grep -Eq '^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?$'
}

trim_trailing_slash() {
    value="$1"
    while [ "${value%/}" != "$value" ]; do
        value="${value%/}"
    done
    printf '%s' "$value"
}

api_origin() {
    printf '%s' "$1" | sed -E 's#^(https?://[^/]+).*#\1#'
}

# JSON string escaping for the values written into browser-readable config.js.
# Even though every accepted value is already restricted to URL-safe ASCII, the
# escaping is what stops a hostile value from breaking out of the script.
json_escape() {
    VALUE="$1" awk 'BEGIN {
        value = ENVIRON["VALUE"];
        length_value = length(value);
        result = "";
        for (i = 1; i <= length_value; i++) {
            char = substr(value, i, 1);
            if (char == "\\") result = result "\\\\";
            else if (char == "\"") result = result "\\\"";
            else if (char == "\n") result = result "\\n";
            else if (char == "\r") result = result "\\r";
            else if (char == "\t") result = result "\\t";
            else if (char == "<") result = result "\\u003C";
            else if (char == ">") result = result "\\u003E";
            else if (char == "&") result = result "\\u0026";
            else result = result char;
        }
        printf "%s", result;
    }'
}

# --- whitelist: APP_API_BASE ------------------------------------------------
api_base=""
api_base_raw="${APP_API_BASE:-}"
if [ -n "$api_base_raw" ]; then
    if valid_api_base "$api_base_raw"; then
        api_base="$(trim_trailing_slash "$api_base_raw")"
    else
        log "APP_API_BASE rejected by validation; using same-origin API base"
    fi
fi
api_origin_value=""
if [ -n "$api_base" ]; then
    api_origin_value="$(api_origin "$api_base")"
fi

# --- whitelist: APP_BASE_PATH ----------------------------------------------
base_path="${APP_BASE_PATH:-/}"
if ! printf '%s' "$base_path" | grep -Eq '^/[A-Za-z0-9_-]*$'; then
    log "APP_BASE_PATH rejected by validation; falling back to /"
    base_path="/"
fi
[ -n "$base_path" ] || base_path="/"

# --- whitelist: APP_IDLE_TIMEOUT_MINUTES -----------------------------------
idle_minutes="${APP_IDLE_TIMEOUT_MINUTES:-}"
case "$idle_minutes" in
    '' | *[!0-9]*)
        idle_minutes="$DEFAULT_IDLE_MINUTES"
        ;;
    *)
        idle_minutes="$(printf '%s' "$idle_minutes" | sed 's/^0*//')"
        [ -n "$idle_minutes" ] || idle_minutes=0
        if [ "${#idle_minutes}" -gt 4 ] || [ "$idle_minutes" -gt "$MAX_IDLE_MINUTES" ]; then
            idle_minutes="$DEFAULT_IDLE_MINUTES"
        fi
        ;;
esac

# --- whitelist: APP_TELEMETRY_ENABLED --------------------------------------
case "${APP_TELEMETRY_ENABLED:-}" in
    true | TRUE | True | 1) telemetry_enabled=true ;;
    *) telemetry_enabled=false ;;
esac

# --- config.js --------------------------------------------------------------
tmp_config="$HTML_ROOT/.config.js.$$"
{
    printf '/* Generated at container start from the environment whitelist. */\n'
    printf 'window.__APP_CONFIG__ = Object.freeze({\n'
    printf '  "apiBase": "%s",\n' "$(json_escape "$api_base")"
    printf '  "basePath": "%s",\n' "$(json_escape "$base_path")"
    printf '  "idleTimeoutMinutes": %s,\n' "$idle_minutes"
    printf '  "telemetryEnabled": %s\n' "$telemetry_enabled"
    printf '});\n'
} > "$tmp_config"
mv "$tmp_config" "$HTML_ROOT/config.js"

# --- security headers (CSP connect-src follows APP_API_BASE) -----------------
csp_connect="'self'"
if [ -n "$api_origin_value" ]; then
    csp_connect="'self' $api_origin_value"
fi
{
    printf "add_header Content-Security-Policy \"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src %s; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'\" always;\n" "$csp_connect"
    printf 'add_header X-Content-Type-Options "nosniff" always;\n'
    printf 'add_header Referrer-Policy "strict-origin-when-cross-origin" always;\n'
    printf 'add_header X-Frame-Options "DENY" always;\n'
} > "$CONF_DIR/runtime-headers.conf"

# --- optional /api reverse proxy -------------------------------------------
upstream="${API_UPSTREAM:-}"
if [ -n "$upstream" ]; then
    if valid_upstream "$upstream"; then
        {
            printf 'location /api/ {\n'
            printf '    include /etc/nginx/conf.d/runtime-headers.conf;\n'
            printf '    proxy_pass %s;\n' "$(trim_trailing_slash "$upstream")"
            printf '    proxy_http_version 1.1;\n'
            printf '    proxy_set_header Host $host;\n'
            printf '    proxy_set_header X-Real-IP $remote_addr;\n'
            printf '    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n'
            printf '    proxy_set_header X-Forwarded-Proto $scheme;\n'
            printf '    proxy_connect_timeout 5s;\n'
            printf '    proxy_read_timeout 30s;\n'
            printf '}\n'
        } > "$CONF_DIR/runtime-api.conf"
        log "proxying /api/ to configured upstream"
    else
        log "API_UPSTREAM rejected by validation; /api stays disabled"
        printf 'location /api/ { return 404; }\n' > "$CONF_DIR/runtime-api.conf"
    fi
else
    printf '# API_UPSTREAM is not set: /api is answered with 404, not the SPA fallback.\nlocation /api/ { return 404; }\n' > "$CONF_DIR/runtime-api.conf"
fi

# --- APP_BASE_PATH: expose the same document tree under the prefix ----------
if [ "$base_path" != "/" ]; then
    prefix="${base_path#/}"
    ln -sfn "$HTML_ROOT" "$HTML_ROOT/$prefix"
fi

log "config.js ready (apiBase=${api_base:-<same-origin>} basePath=${base_path} idle=${idle_minutes}m telemetry=${telemetry_enabled})"
exec "$@"
