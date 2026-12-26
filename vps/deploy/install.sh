set -eu
umask 022
cd "$(dirname "$0")/.."
release=${1:?release digest required}
printf '%s\n' "$release" | grep -Eq '^[0-9a-f]{64}$'
scope=${2:-full}
case "$scope" in full|application) ;; *) exit 1 ;; esac
home=/opt/tttp
target=$home/releases/$release
unit=/etc/systemd/system/tttp.service
play=$unit.d/50-tttp-play.conf
site=/etc/nginx/conf.d/tttp.conf
config=/etc/tttp/service.env
domain=middleframe.duckdns.org
port=17443
origin=https://$domain:$port
cert=/etc/letsencrypt/live/$domain/fullchain.pem
previous=
phase=preflight
test "$(id -u)" = 0
exec 9>/run/lock/tttp-deploy.lock
flock -n 9
if test "$scope" = application; then test -f "$home/.tttp-releases"; fi
test -s api/main.mjs && test -s web/index.html && test -s deploy/tttp.service && test -s deploy/tttp.conf || exit 1
test -z "$(find api web deploy ! -type f ! -type d -print -quit)"
grep -Fxq "Environment=TTTP_ORIGIN=$origin" deploy/tttp.service
grep -Fq "listen $port ssl;" deploy/tttp.conf
/usr/bin/node --check api/main.mjs
systemctl is-active --quiet nginx
nginx -t >/dev/null 2>&1
openssl x509 -in "$cert" -checkend 604800 -noout >/dev/null
openssl x509 -in "$cert" -checkhost "$domain" -noout | grep -q 'does match'
test -f /etc/letsencrypt/live/$domain/privkey.pem
if test -f "$home/.tttp-releases"; then
  exec 7<"$home/.tttp-releases"
  flock -n 7
  test ! -e "$home/.tttp-activating"
  test -L "$home/current"
  previous=$(readlink -e "$home/current")
  printf '%s\n' "$previous" | grep -Eq '^/opt/tttp/releases/[0-9a-f]{64}$'
  cmp -s "$previous/deploy/tttp.service" "$unit"
  cmp -s "$previous/deploy/tttp.conf" "$site"
  if test -e "$play" || test -e "$previous/deploy/50-tttp-play.conf"; then
    cmp -s "$previous/deploy/50-tttp-play.conf" "$play"
  fi
  test -s "$config"
elif test -f "$home/.tttp-initial"; then
  test ! -e "$unit" && test ! -e "$site" && test -s "$config" || exit 1
  if ss -H -ltn "sport = :$port" | grep -q .; then echo status=port-in-use; exit 1; fi
else
  for path in "$home" "$unit" "$site" /etc/tttp /var/lib/tttp /var/lib/private/tttp /run/tttp; do
    if test -e "$path" || test -L "$path"; then echo status=existing-path; exit 1; fi
  done
  if getent passwd tttp >/dev/null || systemctl cat tttp.service >/dev/null 2>&1; then echo status=existing-service; exit 1; fi
  if ss -H -ltn "sport = :$port" | grep -q .; then echo status=port-in-use; exit 1; fi
fi
if test -z "$previous"; then test ! -e "$play"; fi
test ! -L "$play" && test ! -L "$unit.d" || exit 1
with_play=0
if test -d /etc/tttp/play || test -e "$play"; then
  for key in /etc/tttp/play/publisher.pem /etc/tttp/play/receipts.key; do
    test -s "$key" && test ! -L "$key" || exit 1
    stat -c '%u:%a' "$key" | grep -Eq '^0:(400|600)$'
  done
  with_play=1
fi
if test "$with_play" = 1; then
  cat > deploy/50-tttp-play.conf <<'UNIT'
[Service]
Environment=TTTP_PLAY_ISSUER=tttp-play-billing@tic-tac-toe-plus-507212.iam.gserviceaccount.com
LoadCredential=tttp-publisher.pem:/etc/tttp/play/publisher.pem
LoadCredential=tttp-receipts.key:/etc/tttp/play/receipts.key
UNIT
fi
if test "$scope" = application; then
  test "$with_play" = 1
  cmp -s deploy/tttp.service "$unit"
  cmp -s deploy/tttp.conf "$site"
  cmp -s deploy/50-tttp-play.conf "$play"
  test "$(systemctl show --property=User --value tttp.service)" = tttp
fi
echo status=preflight-ok

activate() {
  ln -s "$1" "$home/.new-$$" || return 1
  mv -Tf "$home/.new-$$" "$home/current" || return 1
  if test "$scope" = application; then return 0; fi
  install -m 0644 "$1/deploy/tttp.service" "$unit" || return 1
  install -m 0644 "$1/deploy/tttp.conf" "$site" || return 1
  if test -f "$1/deploy/50-tttp-play.conf"; then
    install -d -m 0755 "$unit.d" || return 1
    install -m 0644 "$1/deploy/50-tttp-play.conf" "$play" || return 1
  elif test -f "$play"; then
    rm -f -- "$play" || return 1
  fi
  systemctl daemon-reload
}

healthy() {
  curl --noproxy '*' -fsS --max-time 3 --unix-socket /run/tttp/api.sock http://localhost/healthz 2>/dev/null | grep -Fq '"ok":true'
}

public() {
  curl --noproxy '*' -sS --max-time 5 --resolve "$domain:$port:127.0.0.1" "$@" 2>/dev/null
}

verify() {
  public -f "$origin/healthz" | grep -Fq '"battleVersion":1' || return 1
  if test "$with_play" = 1; then
    public -f "$origin/healthz" | grep -Fq '"billingConfigured":true' || return 1
  fi
  public -f "$origin/" | grep -Fq 'id="root"' || return 1
  public -f "$origin/privacy" | grep -Fq 'id="root"' || return 1
  public -f "$origin/delete-account" | grep -Fq 'id="root"' || return 1
  test "$(public -o /dev/null -w '%{http_code}' "$origin/api/progress")" = 401 || return 1
  test "$(public -o /dev/null -w '%{http_code}' "$origin/api/billing/google")" = 401 || return 1
  test "$(public -o /dev/null -w '%{http_code}' "$origin/api/league")" = 401 || return 1
  test "$(public -o /dev/null -w '%{http_code}' -X OPTIONS -H 'Origin: https://localhost' "$origin/api/account/transfer")" = 204 || return 1
}

rollback() {
  code=$?
  trap - EXIT
  if test "$code" = 0; then return; fi
  echo "status=failed-$phase"
  set +e
  if test -n "$previous"; then
    if ! activate "$previous" || ! systemctl restart tttp.service || ! rmdir "$home/.tttp-activating"; then
      echo status=rollback-failed
      exit "$code"
    fi
  else
    systemctl disable --now tttp.service >/dev/null 2>&1
    rm -f -- "$site" "$unit" "$play"
    systemctl daemon-reload
  fi
  if test "$scope" = full && nginx -t >/dev/null 2>&1; then systemctl reload nginx; fi
  echo status=rollback-attempted
  exit "$code"
}

if test "$previous" = "$target"; then
  if test "$with_play" = 1 && ! test -s "$play"; then
    echo status=play-redeploy-required
    exit 1
  fi
  healthy
  verify
  echo status=already-current
  exit 0
fi
if ! test -s "$config"; then
  /usr/bin/node --input-type=module <<'JS'
import { mkdirSync, writeFileSync } from "node:fs";
const source = "https://tic-tac-toe-plus-alpha.stofs.chatgpt.site/api/account/deletion/google";
const response = await fetch(source, { redirect: "error", signal: AbortSignal.timeout(10000) });
const id = response.ok && (await response.json()).clientId;
if (typeof id !== "string" || !/^[a-zA-Z0-9._-]+\.apps\.googleusercontent\.com$/.test(id)) throw new Error("google-client-unavailable");
mkdirSync("/etc/tttp", { mode: 0o700 });
writeFileSync("/etc/tttp/service.env", "GOOGLE_AUTH_CLIENT_ID=" + id + "\n", { mode: 0o600, flag: "wx" });
JS
  install -d -m 0755 "$home"
  touch "$home/.tttp-initial"
elif test -n "$previous"; then
  test -f /var/lib/tttp/progress.sqlite
  install -d -m 0700 /var/backups/tttp
  backup=/var/backups/tttp/"$release"-$(date +%s)-before.sqlite
  test ! -e "$backup"
  (umask 077; sqlite3 -readonly /var/lib/tttp/progress.sqlite ".backup '$backup'")
  test "$(sqlite3 -readonly "$backup" 'PRAGMA quick_check')" = ok
fi
install -d -m 0755 "$target/api" "$target/web" "$target/deploy"
install -m 0644 api/main.mjs "$target/api/main.mjs"
install -m 0644 deploy/tttp.service deploy/tttp.conf "$target/deploy/"
if test "$with_play" = 1; then
  install -m 0644 deploy/50-tttp-play.conf "$target/deploy/"
fi
cp -R web/. "$target/web/"
find "$target/web" -type d -exec chmod 0755 {} +
find "$target/web" -type f -exec chmod 0644 {} +
phase=activate
if test -n "$previous"; then mkdir "$home/.tttp-activating"; fi
trap rollback EXIT
activate "$target"
nginx -t >/dev/null 2>&1
phase=start
systemctl restart tttp.service
for step in $(seq 1 30); do if healthy; then break; fi; sleep 0.3; done
healthy
echo status=database-ready
phase=https
if test "$scope" = full; then systemctl reload nginx; fi
for step in $(seq 1 10); do if verify; then break; fi; sleep 0.5; done
verify
if test "$scope" = full; then
  systemctl enable tttp.service >/dev/null 2>&1
  touch "$home/.tttp-releases"
  rm -f -- "$home/.tttp-initial"
fi
if test -n "$previous"; then rmdir "$home/.tttp-activating"; fi
trap - EXIT
echo status=https-ok
