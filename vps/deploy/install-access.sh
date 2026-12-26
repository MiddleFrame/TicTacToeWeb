set -eu
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
test "$(id -u)" = 0
user=tttp-deploy
home=/var/lib/tttp-deploy
lib=/usr/local/lib/tttp-deploy
rule=/etc/sudoers.d/tttp-deploy
phase=preflight
account=0
createdRule=0
cleanup() {
  result=$?
  trap - EXIT
  if test "$result" != 0; then
    echo "status=access-failed-$phase"
    if test "$phase" != preflight; then
      if test "$createdRule" = 1; then rm -f -- "$rule"; fi
      if test "$account" = 1; then rm -f -- "$home/.ssh/key.new"; userdel "$user" >/dev/null 2>&1 || echo status=access-account-remains; fi
      for name in $files; do rm -f -- "$lib/$name"; done
      rmdir "$lib" "$home/.ssh" "$home" 2>/dev/null || echo status=access-paths-remain
    fi
  fi
  exit "$result"
}
files="tttp.conf tttp.service install.sh application.mjs gate.mjs entry.sh"
trap cleanup EXIT
exec 8>/run/lock/tttp-deploy.lock
flock -n 8
test -f /opt/tttp/.tttp-releases
systemctl is-active --quiet tttp.service
cmp -s tttp.service /etc/systemd/system/tttp.service
cmp -s tttp.conf /etc/nginx/conf.d/tttp.conf
test -s /etc/systemd/system/tttp.service.d/50-tttp-play.conf
for cmd in /usr/bin/flock /usr/bin/sudo /usr/bin/env /usr/bin/node /usr/bin/systemctl /usr/sbin/visudo; do test -x "$cmd"; done
for file in "$lib" "$home" "$rule"; do test ! -e "$file" && test ! -L "$file" || exit 1; done
if getent passwd "$user" >/dev/null || getent group "$user" >/dev/null; then exit 1; fi
test "$(wc -l <id_ed25519.pub)" = 1
LC_ALL=C grep -Exq 'ssh-ed25519 [A-Za-z0-9+/]{68} tttp-deploy' id_ed25519.pub
ssh-keygen -lf id_ed25519.pub >/dev/null
/usr/bin/node --check gate.mjs
/usr/bin/node --check application.mjs
/bin/sh -n entry.sh
/bin/sh -n install.sh
visudo -c >/dev/null
cmd="/usr/bin/flock -n $lib/gate.mjs /usr/bin/node $lib/gate.mjs deploy"
printf '%s ALL=(root) NOPASSWD: NOSETENV: %s\n' "$user" "$cmd" > rule
visudo -cf rule >/dev/null
printf 'restrict,command="/bin/sh %s/entry.sh" %s\n' "$lib" "$(cat id_ed25519.pub)" > authorized
mkdir -m 0755 "$lib"
phase=files
mkdir -m 0755 "$home" "$home/.ssh"
install -o root -g root -m 0644 $files "$lib/"
phase=account
useradd --system --user-group --no-create-home --home-dir "$home" --shell /bin/sh --password '*' "$user"
account=1
phase=policy
install -m 0440 -o root -g root rule "$rule"
createdRule=1
visudo -c >/dev/null
sudo -n -l -U "$user" -- $cmd >/dev/null
phase=state
runuser -u "$user" -- /usr/bin/env -i SSH_ORIGINAL_COMMAND=status /bin/sh "$lib/entry.sh" | grep -Exq 'active=[a-f0-9]{64}'
install -o root -g root -m 0644 authorized "$home/.ssh/key.new"
mv -T "$home/.ssh/key.new" "$home/.ssh/authorized_keys"
trap - EXIT
echo status=access-installed
