#!/usr/bin/env bash
# Run a Playwright spec against a THROWAWAY COPY of the app in which Clerk sign-in is replaced by local stubs.
#
#   bash scripts/e2e/stubbed-auth-harness.sh [spec-file] [extra playwright args]
#   npm run test:e2e:interview-answer-submit
#
# Why a copy: the real app signs everyone in through Clerk, and tests that drive the real interview page need a page
# that renders without a login. The safe way to get one is NOT an auth-bypass switch inside the real next.config.js or
# middleware (a switch like that could be turned on by mistake in production). Instead this script copies the repo to
# a temp folder, swaps `@clerk/nextjs` for the stubs in ./stubs inside THAT COPY ONLY, starts `next dev` there on
# 127.0.0.1, runs the spec against it, then stops the server and deletes the copy. Nothing in the real repo is edited.
# The spec mocks every /api call itself, so no database, OpenAI key or Clerk key is needed.
#
# Needs: node_modules installed in the repo, Chromium for Playwright (see playwright.config.js), and a free port.
# Env:   E2E_PORT (default 3100)
#        E2E_FAKE_SIMLI=1  also swap the `simli-client` package for scripts/e2e/stubs/simli-client.js (again inside the copy
#                          only), so the video interview's live-interviewer path runs in the browser without a picture service
#        E2E_FAKE_CLIPS=1  also give the throwaway copy nine stand-in recordings of the interviewers (scripts/e2e/stubs/make-fake-clips.mjs),
#                          so the interviewer screens' play button, Stop and failure notice exist to be tested; without it the copy has
#                          the repo's own list of recordings (none, until they have been made with the admin clip maker)
#        E2E_DEV_LOG=<file>  copy the throwaway dev server's output to this file when the run ends (compile errors land there)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SPEC="${1:-tests/e2e/interview-answer-submit.spec.js}"
[ "$#" -gt 0 ] && shift || true
PORT="${E2E_PORT:-3100}"

# Never run next to a real deployment: the stubs accept anyone as signed in.
if [ -n "${RENDER:-}" ] || [ "${NODE_ENV:-}" = "production" ]; then
  echo "refusing to run: this harness fakes sign-in and must never run in a deployed environment" >&2
  exit 2
fi
if [ ! -d "$ROOT/node_modules" ]; then echo "node_modules not found in $ROOT (run npm install first)" >&2; exit 2; fi
if [ ! -f "$ROOT/$SPEC" ]; then echo "spec not found: $SPEC" >&2; exit 2; fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/ncj-e2e-stub.XXXXXX")"
SERVER_PID=""
cleanup() {
  if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true; fi
  # E2E_DEV_LOG=<file>: keep the dev server's own output (compile errors show up there and nowhere else)
  if [ -n "${E2E_DEV_LOG:-}" ] && [ -f "$WORK/dev.log" ]; then cp "$WORK/dev.log" "$E2E_DEV_LOG" 2>/dev/null || true; fi
  rm -rf "$WORK"
}
trap cleanup EXIT INT TERM

echo "==> copying the app to a throwaway folder ($WORK)"
( cd "$ROOT" && tar --exclude=./node_modules --exclude=./.next --exclude=./.git --exclude=./test-results --exclude=./playwright-report -cf - . ) | ( cd "$WORK" && tar -xf - )
ln -s "$ROOT/node_modules" "$WORK/node_modules"
mkdir -p "$WORK/stubs"
cp "$ROOT/scripts/e2e/stubs/clerk.js" "$ROOT/scripts/e2e/stubs/clerk-server.js" "$WORK/stubs/"
if [ "${E2E_FAKE_SIMLI:-}" = "1" ]; then
  cp "$ROOT/scripts/e2e/stubs/simli-client.js" "$WORK/stubs/"
  # The stand-in draws the repo's own reference portrait of the first interviewer as a still photo (see the header of the stub), so a
  # screenshot shows a real person's picture framed on the screen. It is served from the throwaway copy only; without the file the
  # stand-in draws a plain silhouette instead.
  PORTRAIT="$ROOT/services/interview/avatar/reference-portraits/character-01-amara.png"
  if [ -f "$PORTRAIT" ]; then mkdir -p "$WORK/public/__e2e" && cp "$PORTRAIT" "$WORK/public/__e2e/portrait.png"; fi
fi

if [ "${E2E_FAKE_CLIPS:-}" = "1" ]; then
  node "$ROOT/scripts/e2e/stubs/make-fake-clips.mjs" "$WORK"
fi

echo "==> swapping Clerk (and, with E2E_FAKE_SIMLI=1, the picture service) for the stubs inside the copy only"
( cd "$WORK" && node -e '
  const fs = require("fs")
  const file = "next.config.js"
  let src = fs.readFileSync(file, "utf8")
  const marker = "webpack(config, { dev }) {"
  if (!src.includes(marker)) { console.error("next.config.js changed shape: cannot find the webpack hook to patch"); process.exit(3) }
  let patch = marker + "\n    {\n      const path = require(\"path\")\n      config.resolve.alias = config.resolve.alias || {}\n      config.resolve.alias[\"@clerk/nextjs/server$\"] = path.resolve(__dirname, \"stubs/clerk-server.js\")\n      config.resolve.alias[\"@clerk/nextjs$\"] = path.resolve(__dirname, \"stubs/clerk.js\")"
  if (process.env.E2E_FAKE_SIMLI === "1") patch += "\n      config.resolve.alias[\"simli-client$\"] = path.resolve(__dirname, \"stubs/simli-client.js\")"
  patch += "\n    }"
  fs.writeFileSync(file, src.replace(marker, patch))
' )
# The real config polls files every 2s in dev, which is pointless for a copy that never changes.
sed -i 's/poll: 2000,/poll: false,/' "$WORK/next.config.js"

echo "==> starting next dev on 127.0.0.1:$PORT"
( cd "$WORK" && NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=3072 ./node_modules/.bin/next dev -p "$PORT" -H 127.0.0.1 ) > "$WORK/dev.log" 2>&1 &
SERVER_PID=$!

for i in $(seq 1 90); do
  if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/"; then break; fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then echo "dev server exited early:" >&2; tail -30 "$WORK/dev.log" >&2; exit 4; fi
  sleep 2
done
echo "==> warming up the pages the specs use (first compile is slow)"
curl -s -o /dev/null --max-time 120 "http://127.0.0.1:$PORT/interview" || true

echo "==> running $SPEC"
cd "$ROOT"
E2E_AUTH_BYPASS=1 PLAYWRIGHT_BASE_URL="http://127.0.0.1:$PORT" npx playwright test "$SPEC" --reporter=list "$@"
