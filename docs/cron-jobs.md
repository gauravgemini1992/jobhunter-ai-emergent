# Scheduled jobs (Render cron)

There is **one** scheduled job that matters in production: `notcookedjobs-production-company-ingestion`
(`crn-daimkc9594qs739codl0`). It runs once an hour and does two things, in this order:

1. `POST /api/cron/process-reminders` : turns due application reminders into in-app notifications, checks
   offers that are about to expire, and retries pending e-mails. Bounded (200 reminders per run) and idempotent.
2. `POST /api/cron/ingest-company-jobs` : the direct-company job ingestion (takes about a minute).

Both calls carry the same bearer token, the job's own `CRON_SECRET`, which must equal the `CRON_SECRET` on
the `notcookedjobs-production` web service. The entry point is
`scripts/cron/ingest-company-jobs-production.mjs`; it reuses `run()` from
`scripts/cron/process-reminders-production.mjs`.

## Rules the job follows

- The two calls are independent. If one fails the other still runs.
- The job exits 1 if either call failed, so Render still reports a failed run (and e-mails you).
- The last log line says which part: `SUMMARY ingest=ok reminders=ok` (`ok`, `failed`, or `skipped`).
- No `CRON_SECRET` on the job means no request is sent at all (it fails closed).
- Kill switch: set `CRON_ALSO_PROCESS_REMINDERS=off` on the cron job and it goes back to ingestion only.
- `INGEST_CRON_TARGET_URL` (tests, escape hatch) moves both calls to that origin. The reminders call can
  never stay pointed at production by accident. `PROCESS_REMINDERS_CRON_TARGET_URL` overrides only the
  reminders call.

## Why reminders moved here

The separate `notcookedjobs-production-reminders` cron job (`crn-dak0tkqd0e5s73e26qvg`) was created without
its own `CRON_SECRET`, so it refused to call the endpoint and failed every hour with a failure e-mail.
Running reminders inside the job that already has a working secret removes the second secret and the second
scheduled service. The old job is suspended. It can be deleted from the Render dashboard; nothing depends on it.

## Checking it

- Render logs for the ingestion cron job: search for `SUMMARY`.
- Web service request logs: two `POST` lines per hour, `/api/cron/process-reminders` then
  `/api/cron/ingest-company-jobs`, both with status 200.
- Tests: `npm run test:cron-ingest-company-jobs-production` (36 checks) and
  `npm run test:cron-process-reminders-production` (16 checks). Both run against a local mock server and
  never call production.
