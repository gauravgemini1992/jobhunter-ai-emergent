#!/usr/bin/env bash
# 08 — MongoDB connectivity check.
# Uses mongosh if available, else uses `mongo` legacy client. Times out after 8s.
set -euo pipefail

MONGO_URL=$(grep -E "^MONGO_URL=" /app/.env | head -1 | cut -d= -f2- | sed -E 's/^"|"$//g' | xargs)

if [ -z "$MONGO_URL" ]; then
  echo "❌ MONGO_URL not set"
  exit 1
fi

# Try mongosh first (preferred), then legacy mongo.
if command -v mongosh >/dev/null 2>&1; then
  timeout 8 mongosh "$MONGO_URL" --quiet --eval 'db.runCommand({ ping: 1 }).ok' >/tmp/mongo_ping.out 2>&1
  RC=$?
elif command -v mongo >/dev/null 2>&1; then
  timeout 8 mongo "$MONGO_URL" --quiet --eval 'db.runCommand({ ping: 1 }).ok' >/tmp/mongo_ping.out 2>&1
  RC=$?
else
  echo "⚠️  No mongo client installed — skipping ping. (CI environments should have one.)"
  exit 0
fi

if [ $RC -ne 0 ] || ! grep -q "^1$" /tmp/mongo_ping.out; then
  echo "❌ MongoDB ping failed"
  cat /tmp/mongo_ping.out
  exit 1
fi

echo "✅ MongoDB reachable and responsive."
exit 0
