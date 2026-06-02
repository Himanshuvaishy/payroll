#!/usr/bin/env bash
#
# Atomic Next.js frontend deploy. Builds into a sibling directory and
# swaps it into place ONLY after the build succeeds — eliminates the
# ~2-30s "Internal Server Error" window where the running Next.js
# server can't find .next/server/pages/500.html etc. because the
# build is in the middle of rewriting them.
#
# Usage:
#   /opt/payroll/deploy-frontend.sh /opt/payroll/frontend           payroll-frontend
#   /opt/payroll/deploy-frontend.sh /opt/payroll-staging/frontend   payroll-frontend-staging
#
# Behaviour:
#   1. Build into <root>/.next-new (existing <root>/.next is untouched
#      — the running server keeps serving the old bundle through the
#      entire build).
#   2. On build success: atomic rename .next → .next-old, .next-new → .next.
#      Both renames are single mv calls on the same filesystem, so each
#      is atomic in the kernel.
#   3. systemctl restart the service (fast — Next.js boots in <1s).
#   4. Remove .next-old in the background (the running server holds
#      open file handles to its files via inode reference; Linux keeps
#      those readable even after the rename. Removing the directory
#      after restart is safe because the new process points at .next).
#   5. On build failure: cleanup .next-new and exit non-zero. The
#      running server keeps serving the old bundle — zero downtime
#      even on a broken build.

set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "Usage: $0 <frontend-root> <systemd-service>" >&2
  echo "Example: $0 /opt/payroll/frontend payroll-frontend" >&2
  exit 64
fi

ROOT="$1"
SERVICE="$2"

cd "$ROOT"

# Bail early on missing essentials so we don't half-deploy.
[ -f package.json ] || { echo "missing package.json in $ROOT" >&2; exit 1; }

echo "=== build into .next-new ==="
# Clean any leftover from a previously-aborted build.
rm -rf .next-new

# Build with NEXT_DIST_DIR pointing at the sibling directory. The
# distDir option in next.config.ts honours this env var.
NEXT_DIST_DIR=.next-new npm run build

if [ ! -d .next-new ]; then
  echo "Build did not produce .next-new — aborting" >&2
  exit 2
fi

if [ ! -f .next-new/required-server-files.json ]; then
  echo "Build produced .next-new but it's incomplete (no required-server-files.json) — aborting" >&2
  rm -rf .next-new
  exit 3
fi

echo "=== atomic swap ==="
# Move OLD aside, NEW into place. These are single rename(2) syscalls
# on the same filesystem, so each one is atomic from the kernel's
# point of view. There IS a tiny window (microseconds) between the
# two where .next doesn't exist — but the running server already has
# the old .next opened via inode and Linux keeps those reachable.
rm -rf .next-old
[ -d .next ] && mv .next .next-old
mv .next-new .next

echo "=== restart $SERVICE ==="
systemctl restart "$SERVICE"

# Wait briefly for the new process to come up so the caller can spot
# a failure synchronously rather than walking away thinking it shipped.
sleep 4
if ! systemctl is-active --quiet "$SERVICE"; then
  echo "Service $SERVICE failed to start after deploy — rolling back" >&2
  if [ -d .next-old ]; then
    rm -rf .next
    mv .next-old .next
    systemctl restart "$SERVICE"
  fi
  exit 4
fi

echo "=== cleanup ==="
# Drop the old bundle in the background. Already-open file handles on
# the previous server (now exited) stay valid until they close — and
# they're closed by now anyway since systemctl restart killed it.
nohup rm -rf .next-old >/dev/null 2>&1 &

echo "=== done · $SERVICE running ==="
