set -e
cd /
case "$SSH_ORIGINAL_COMMAND" in
  status)
    exec /usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/flock -s -n /opt/tttp/.tttp-releases /usr/bin/node /usr/local/lib/tttp-deploy/gate.mjs status
    ;;
  check)
    exec /usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/node /usr/local/lib/tttp-deploy/gate.mjs "$SSH_ORIGINAL_COMMAND"
    ;;
  deploy)
    exec /usr/bin/env -i /usr/bin/sudo -n -- /usr/bin/flock -n /usr/local/lib/tttp-deploy/gate.mjs /usr/bin/node /usr/local/lib/tttp-deploy/gate.mjs deploy
    ;;
  *) exit 64 ;;
esac
