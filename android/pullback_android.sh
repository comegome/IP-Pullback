#!/system/bin/sh
# Standalone Android IPv6 Google IP Pullback Script
# Runs directly on Android under /data/local/tmp/ (detached from PC).

ENV_FILE="/data/local/tmp/android-pullback.env"
[ -f "$ENV_FILE" ] && . "$ENV_FILE"

EXPECTED_IPV6="${EXPECTED_IPV6:-}"
REQUIRE_GOOGLE_V4_BLOCKED="${REQUIRE_GOOGLE_V4_BLOCKED:-1}"
LAT_PREFIX="${LAT_PREFIX:-1.}"
LAT_MIN="${LAT_MIN:-2747}"
LAT_MAX="${LAT_MAX:-3047}"
LON_PREFIX="${LON_PREFIX:-103.}"
LON_MIN="${LON_MIN:-8351}"
LON_MAX="${LON_MAX:-8651}"
ACTIVE_START_HOUR="${ACTIVE_START_HOUR:-8}"
ACTIVE_END_HOUR="${ACTIVE_END_HOUR:-23}"
MIN_INTERVAL_MIN="${MIN_INTERVAL_MIN:-45}"
MAX_INTERVAL_MIN="${MAX_INTERVAL_MIN:-90}"
SCREEN_OFF_AFTER_ROUND="${SCREEN_OFF_AFTER_ROUND:-1}"
CHECK_GOOGLE_REGION="${CHECK_GOOGLE_REGION:-1}"

LOG_FILE="/data/local/tmp/pullback_android.log"
PID_FILE="/data/local/tmp/pullback_android.pid"

log() {
    ts="$(date '+%Y-%m-%d %H:%M:%S')"
    echo "[$ts] $1" >> "$LOG_FILE"
}

sleep_screen() {
    if [ "$SCREEN_OFF_AFTER_ROUND" = "1" ]; then
        input keyevent KEYCODE_SLEEP >/dev/null 2>&1
        log "Screen turned off (KEYCODE_SLEEP)."
    fi
}

rand_range() {
    min=$1
    max=$2
    span=$((max - min + 1))
    r=$((RANDOM % span))
    echo $((min + r))
}

pick_map_query() {
    idx=$((RANDOM % 10))
    case "$idx" in
        0) echo "Marina+Bay+Sands+Singapore" ;;
        1) echo "Gardens+by+the+Bay+Singapore" ;;
        2) echo "Orchard+Road+Singapore" ;;
        3) echo "Raffles+Place+MRT+Singapore" ;;
        4) echo "Clarke+Quay+Singapore" ;;
        5) echo "Bugis+Junction+Singapore" ;;
        6) echo "VivoCity+Singapore" ;;
        7) echo "Maxwell+Food+Centre+Singapore" ;;
        8) echo "Changi+Airport+Singapore" ;;
        *) echo "Merlion+Park+Singapore" ;;
    esac
}

pick_search_query() {
    idx=$((RANDOM % 10))
    case "$idx" in
        0) echo "coffee+shop+near+me" ;;
        1) echo "DBS+bank+near+me" ;;
        2) echo "FairPrice+near+me" ;;
        3) echo "MRT+station+near+me" ;;
        4) echo "hawker+centre+near+me" ;;
        5) echo "7-Eleven+near+me" ;;
        6) echo "restaurant+near+me" ;;
        7) echo "pharmacy+near+me" ;;
        8) echo "food+court+near+me" ;;
        *) echo "ATM+near+me" ;;
    esac
}

gen_coord() {
    lat_i=$(rand_range "$LAT_MIN" "$LAT_MAX")
    lon_i=$(rand_range "$LON_MIN" "$LON_MAX")
    lat_tail=$(rand_range 10 99)
    lon_tail=$(rand_range 10 99)
    LAT="${LAT_PREFIX}${lat_i}${lat_tail}"
    LON="${LON_PREFIX}${lon_i}${lon_tail}"
}

run_once() {
    log "=== Starting pullback round (Android local) ==="

    ip6="$(/system/bin/curl -fsS --max-time 10 https://api64.ipify.org 2>/dev/null | tr -d '\r\n')"
    g6="$(/system/bin/curl -6 -sS -o /dev/null -w '%{http_code}' --max-time 8 https://www.google.com/generate_204 2>/dev/null)"
    g4="$(/system/bin/curl -4 -sS -o /dev/null -w '%{http_code}' --max-time 5 https://www.google.com/generate_204 2>/dev/null)"

    log "Egress check: ipv6=${ip6:-NONE} | google_v6=${g6:-ERR} | google_v4=${g4:-000}"

    if [ -n "$EXPECTED_IPV6" ] && [ "$ip6" != "$EXPECTED_IPV6" ]; then
        log "ABORT: Expected ipv6=$EXPECTED_IPV6, got ${ip6:-NONE}. Skipping round."
        return 1
    fi
    if [ "$g6" != "204" ]; then
        log "ABORT: google_v6 expected 204, got ${g6:-ERR}. Skipping round."
        return 1
    fi
    if [ "$REQUIRE_GOOGLE_V4_BLOCKED" = "1" ] && [ "$g4" = "204" ]; then
        log "ABORT: google_v4 is reachable (204) while pure IPv6 mode is required. Skipping round."
        return 1
    fi

    if [ "$CHECK_GOOGLE_REGION" = "1" ]; then
        g_reg="$(/system/bin/curl -6 -s --max-time 10 -A "Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36" "https://www.google.com/?hl=en" 2>/dev/null | grep -oE '<span class="Q8LRLc">[^<]+</span>' | head -n 1 | cut -d'>' -f2 | cut -d'<' -f1 | tr -d '\r\n')"
        yt_gl="$(/system/bin/curl -6 -s --max-time 10 "https://www.youtube.com/" 2>/dev/null | grep -oE '"GL":"[A-Z]{2}"' | head -n 1 | cut -d'"' -f4 | tr -d '\r\n')"
        log "Google IPv6 region: google=${g_reg:-UNKNOWN} | youtube=${yt_gl:-UNKNOWN}"
    fi

    gen_coord
    appops set io.appium.settings android:mock_location allow >/dev/null 2>&1
    am start-foreground-service -e latitude "$LAT" -e longitude "$LON" -e altitude "12.0" io.appium.settings/.LocationService >/dev/null 2>&1
    log "Mock GPS updated to lat=$LAT, lon=$LON"
    sleep 2

    input keyevent KEYCODE_WAKEUP >/dev/null 2>&1
    wm dismiss-keyguard >/dev/null 2>&1
    sleep 1

    map_q="$(pick_map_query)"
    log "Opening Google Maps directions (Your Location -> $map_q)"
    am start -a android.intent.action.VIEW -d "https://www.google.com/maps/dir/?api=1&destination=${map_q}" com.google.android.apps.maps >/dev/null 2>&1
    sleep 14

    input keyevent KEYCODE_WAKEUP >/dev/null 2>&1
    search_q1="$(pick_search_query)"
    log "Opening Chrome local search #1 (triggers fresh GPS): $search_q1"
    am start -a android.intent.action.VIEW -d "https://www.google.com/search?q=${search_q1}" com.android.chrome >/dev/null 2>&1
    sleep 9

    input keyevent KEYCODE_WAKEUP >/dev/null 2>&1
    search_q2="$(pick_search_query)"
    log "Opening Chrome local search #2 (sends fresh GPS): $search_q2"
    am start -a android.intent.action.VIEW -d "https://www.google.com/search?q=${search_q2}" com.android.chrome >/dev/null 2>&1
    sleep 9
    input keyevent 93 93 93 93 93 93 93 93 KEYCODE_MOVE_END >/dev/null 2>&1
    sleep 3

    log "=== Round completed successfully ==="
    sleep_screen
    return 0
}

if [ "$1" = "--once" ]; then
    run_once
    exit $?
fi

echo $$ > "$PID_FILE"
log "Android local daemon started (PID=$$, active hours ${ACTIVE_START_HOUR}:00-${ACTIVE_END_HOUR}:00, interval ${MIN_INTERVAL_MIN}-${MAX_INTERVAL_MIN} min)."

while true; do
    hour="$(date '+%H')"
    hour_num=$((10#$hour))
    if [ "$hour_num" -ge "$ACTIVE_START_HOUR" ] && [ "$hour_num" -lt "$ACTIVE_END_HOUR" ]; then
        run_once
        sleep_min=$(rand_range "$MIN_INTERVAL_MIN" "$MAX_INTERVAL_MIN")
        log "Sleeping ${sleep_min} minutes until next round..."
        sleep $((sleep_min * 60))
    else
        log "Outside active hours (${ACTIVE_START_HOUR}:00-${ACTIVE_END_HOUR}:00). Sleeping 20 minutes..."
        sleep 1200
    fi
done
