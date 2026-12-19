#!/usr/bin/env bash
# npm run local:linux / online:linux: the Linux and macOS versions of local.ps1 and online.ps1.
# Sourcing this file only defines the functions, so tests can call them without starting anything.
set -euo pipefail

# Replaces the "var <name> = ...;" line in <file> with "var <name> = <value>;", or appends it.
# Values are written literally: no sed, so URLs need no escaping.
set_config_value() {
    local file="$1" name="$2" value="$3"
    local wanted="var $name = $value;"
    local temp line found=0
    temp="$(mktemp "$file.XXXXXX")"

    # "|| -n" keeps a last line that has no newline
    while IFS= read -r line || [[ -n $line ]]; do
        # A config written on Windows ends lines with CR, so match without it
        if [[ ${line%$'\r'} == "var $name = "*";" ]]; then
            printf '%s\n' "$wanted" >>"$temp"
            found=1
        else
            printf '%s\n' "$line" >>"$temp"
        fi
    done <"$file"

    if ((found == 0)); then
        printf '%s\n' "$wanted" >>"$temp"
    fi
    mv "$temp" "$file"
}

fail() {
    echo "$1" >&2
    exit 1
}

check_common() {
    local tool
    for tool in bonezegei bzg; do
        if ! command -v "$tool" >/dev/null 2>&1; then
            fail "$tool isn't installed or isn't on PATH."
        fi
    done
    if [[ ! -f config.bzg ]]; then
        cp config.example.bzg config.bzg
        echo "Made config.bzg from config.example.bzg. Put your OAuth keys in it; until then the sign-in buttons stay hidden."
    fi
    if [[ ! -f lib/http.bzg ]]; then
        bzg install
    fi
}

# The OAuth callbacks are built from baseUrl, so it is the only address to change
write_config() {
    set_config_value config.bzg port 3500
    set_config_value config.bzg baseUrl "\"$1\""
}

run_local() {
    local base_url="http://localhost:3500"
    check_common
    write_config "$base_url"

    echo ""
    echo "  Open $base_url"
    echo "  Google redirect URI:  $base_url/google-callback"
    echo "  GitHub callback URL:  $base_url/github-callback"
    echo "  Ctrl+C stops the server."
    echo ""
    exec bonezegei app.bzg
}

# Prints the first quick tunnel address in cloudflared's log, or nothing yet
extract_tunnel_url() {
    local log="$1"
    if [[ ! -f $log ]]; then
        return 0
    fi
    grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$log" | head -n 1 || true
}

tunnel_pid=""
proxy_pid=""

stop_helpers() {
    local pid
    for pid in "$tunnel_pid" "$proxy_pid"; do
        if [[ -n $pid ]]; then
            kill "$pid" 2>/dev/null || true
            wait "$pid" 2>/dev/null || true
        fi
    done
    tunnel_pid=""
    proxy_pid=""
}

# Waits up to 30 s for cloudflared to log its address, stopping early if a helper dies
wait_for_tunnel_url() {
    local log="$1" url="" attempt
    for ((attempt = 0; attempt < 30; attempt++)); do
        sleep 1
        url="$(extract_tunnel_url "$log")"
        if [[ -n $url ]]; then
            echo "$url"
            return 0
        fi
        if ! kill -0 "$tunnel_pid" 2>/dev/null; then
            fail "cloudflared stopped. Its log is in $log"
        fi
        if ! kill -0 "$proxy_pid" 2>/dev/null; then
            fail "tunnel-proxy stopped. Is port 3501 already in use?"
        fi
    done
    fail "No tunnel address after 30 seconds. Check your connection and try again."
}

# Same layout as online.ps1: cloudflared -> tunnel-proxy on 3501 -> app.bzg on 3500
run_online() {
    local log="${TMPDIR:-/tmp}/livemap-cloudflared.log" url tool
    check_common
    for tool in cloudflared node; do
        if ! command -v "$tool" >/dev/null 2>&1; then
            fail "$tool isn't installed or isn't on PATH."
        fi
    done

    # Ctrl+C or kill exits through the EXIT trap, which stops cloudflared and tunnel-proxy
    trap stop_helpers EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM

    # Fixes the WebSocket header casing cloudflared sends, which http.dll rejects
    node scripts/tunnel-proxy.js &
    proxy_pid=$!

    rm -f "$log"
    # --config /dev/null skips ~/.cloudflared/config.yml, whose catch-all rule 404s quick tunnels
    cloudflared tunnel --config /dev/null --url http://localhost:3501 2>"$log" &
    tunnel_pid=$!

    url="$(wait_for_tunnel_url "$log")"
    write_config "$url"

    echo ""
    echo "  Address to share:     $url"
    echo "  Google redirect URI:  $url/google-callback"
    echo "    paste under Authorized redirect URIs: https://console.cloud.google.com/apis/credentials"
    echo "  GitHub callback URL:  $url/github-callback"
    echo "    replace the Authorization callback URL: https://github.com/settings/developers"
    echo ""
    echo "  The address changes every run, so update both each time. It can take a minute to start working."
    echo "  Ctrl+C stops everything."
    echo ""
    # No exec: this shell must stay alive so the EXIT trap stops the helpers
    bonezegei app.bzg
}

main() {
    local mode="${1:-}"
    if [[ $mode != "local" && $mode != "online" ]]; then
        echo "Usage: scripts/run.sh local|online" >&2
        exit 2
    fi
    # bzg run starts every package.json script at once; npm sets npm_lifecycle_event and bzg doesn't
    if [[ -z ${npm_lifecycle_event:-} ]]; then
        echo "Skipping: start this with npm run $mode:linux."
        exit 0
    fi

    cd "$(dirname "${BASH_SOURCE[0]}")/.."
    if [[ $mode == "local" ]]; then
        run_local
    fi
    run_online
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
