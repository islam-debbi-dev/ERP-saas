#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 VPS (as root). Safe to run twice.
# docs/runbook.md, "First server setup", lists what to do before and after.
# Contabo has no network firewall, so this host is the only line of defence:
# key-only SSH, fail2ban, ufw, and no published Postgres port.
set -euo pipefail

# 0. Never lock the owner out: password login goes off only if a key is installed.
has_key() {
  local f
  for f in /root/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys; do
    if [ -f "$f" ] && grep -qE '^[[:space:]]*(ssh-|ecdsa-|sk-)' "$f"; then
      return 0
    fi
  done
  return 1
}
if ! has_key; then
  echo "No SSH key found in /root/.ssh/authorized_keys or /home/deploy/.ssh/authorized_keys." >&2
  echo "Nothing was changed. From the owner's machine run:" >&2
  echo "  ssh-copy-id root@<server ip>" >&2
  echo "Then run this script again." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl ufw unattended-upgrades fail2ban

# 1. SSH: keys only. The drop-in is rewritten each run, so a second run changes nothing.
mkdir -p /etc/ssh/sshd_config.d
cat >/etc/ssh/sshd_config.d/10-erp-hardening.conf <<'CONF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
# Bots hammer port 22 on a public IP. With the default MaxStartups 10:30:100, sshd
# drops new connections at random while 10 handshakes are pending, and a CI deploy
# was cut that way. Allow more pending handshakes and give each one less time.
MaxStartups 50:30:200
LoginGraceTime 20
CONF
sshd -t
# Ubuntu 24.04 starts sshd through ssh.socket. A reload of ssh.service applies the
# new config to sshd; the socket only passes connections on, so it needs no restart.
if command -v systemctl >/dev/null && [ -d /run/systemd/system ]; then
  systemctl enable ssh.socket >/dev/null 2>&1 || true
  if systemctl is-active --quiet ssh; then
    systemctl reload ssh
  else
    # sshd is not running yet (socket only): it starts on the next connection
    # and reads the new config. Start it now so the check below is real.
    systemctl start ssh
  fi
fi

# 2. fail2ban: ban hosts that fail SSH logins. Ubuntu 24.04 logs to journald.
mkdir -p /etc/fail2ban/jail.d
cat >/etc/fail2ban/jail.d/erp-sshd.local <<'CONF'
[sshd]
enabled = true
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
CONF
if command -v systemctl >/dev/null && [ -d /run/systemd/system ]; then
  systemctl enable fail2ban
  systemctl restart fail2ban
fi

# 3. Security updates on. Automatic reboot stays off: the owner reboots in a quiet
# window (kernel updates apply after a reboot).
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CONF

# 4. Swap: 2 GB file if the host has none, and a low swappiness.
if [ -z "$(swapon --show --noheadings)" ]; then
  if [ ! -f /swapfile ]; then
    fallocate -l 2G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
  fi
  swapon /swapfile
fi
grep -qE '^/swapfile[[:space:]]' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
echo 'vm.swappiness=10' >/etc/sysctl.d/99-erp-swappiness.conf
sysctl -q -p /etc/sysctl.d/99-erp-swappiness.conf || true

# 5. Docker Engine + Compose plugin from Docker's repository.
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
fi

# 6. Docker log rotation. An existing daemon.json is never overwritten.
DAEMON_JSON=/etc/docker/daemon.json
WANT='{
  "log-driver": "json-file",
  "log-opts": { "max-size": "20m", "max-file": "5" }
}'
mkdir -p /etc/docker
if [ ! -f "$DAEMON_JSON" ]; then
  printf '%s\n' "$WANT" >"$DAEMON_JSON"
  # Restart only while no container runs yet (a restart would stop a live stack).
  if [ -z "$(docker ps -q)" ]; then
    systemctl restart docker
  else
    echo "Log rotation written. Containers are running: restart Docker in a quiet window."
  fi
elif [ "$(tr -d '[:space:]' <"$DAEMON_JSON")" != "$(printf '%s' "$WANT" | tr -d '[:space:]')" ]; then
  echo "WARNING: $DAEMON_JSON already exists and differs. Left unchanged." >&2
  echo "Add log-driver json-file with max-size 20m and max-file 5 by hand." >&2
fi

# 7. Firewall: SSH and the web only. Postgres is never exposed.
# Docker bypasses ufw for published ports, so no service but Caddy may publish one.
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

# Deploy user (CI connects as it); it may run docker, nothing else.
id deploy >/dev/null 2>&1 || useradd -m -s /bin/bash -G docker deploy
mkdir -p /srv/erp/deploy /srv/erp/downloads
chown -R deploy:deploy /srv/erp
docker network create erp-edge >/dev/null 2>&1 || true
echo "Done. Next: add the CI public key to ~deploy/.ssh/authorized_keys, create"
echo "/srv/erp/{staging,production}.env and /srv/erp/deploy/caddy/.env (runbook)."
