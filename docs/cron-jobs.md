# Scheduled jobs (Render cron)

There is **one** scheduled job that matters in production: `notcookedjobs-production-company-ingestion`
(`crn-daimkc9594qs739codl0`). It runs once an hour and does two things, in this order:

1. `POST /api/cron/process-reminders` : turns due application reminders into in-app notifications, checks
   offers that are about to expire, and retries pending e-mails. Bounded (200 reminders per run) and idempotent.
2. `POST /api/cron/ingest-company-jobs` : first the hourly housekeeping (storage report and the retention
   sweep that deletes old listings), then the direct-company job ingestion (takes about a minute), **but only
   when a pull is due: new listings are pulled once every 3 hours** (see below).

Both calls carry the same bearer token, the job's own `CRON_SECRET`, which must equal the `CRON_SECRET` on
the `notcookedjobs-production` web service. The entry point is
`scripts/cron/ingest-company-jobs-production.mjs`; it reuses `run()` from
`scripts/cron/process-reminders-production.mjs`.

## Rules the job follows

- The two calls are independent. If one fails the other still runs.
- The job exits 1 if either call failed, so Render still reports a failed run (and e-mails you).
- The last log line says which part: `SUMMARY ingest=ok reminders=ok` (`ok`, `failed`, or `skipped`). On the
  hours when no pull is due it reads `SUMMARY ingest=skipped reminders=ok`: that is a normal run, exit code 0.
- No `CRON_SECRET` on the job means no request is sent at all (it fails closed).
- Kill switch: set `CRON_ALSO_PROCESS_REMINDERS=off` on the cron job and it goes back to ingestion only.
- `INGEST_CRON_TARGET_URL` (tests, escape hatch) moves both calls to that origin. The reminders call can
  never stay pointed at production by accident. `PROCESS_REMINDERS_CRON_TARGET_URL` overrides only the
  reminders call.

## How often are new listings pulled? Every 3 hours (decided by the app)

The Render schedule stays **hourly** because reminders and the housekeeping need it. The ingestion endpoint
itself decides whether a pull is due, using one small document (`job_pull_state`, `_id: "company-ingestion"`).
When nothing is due it answers `200 {"ok":true,"skipped":true,"reason":"not_due","next_due_at":"..."}` and
does nothing else, so two of every three hourly calls are near-instant.

- `INGEST_EVERY_HOURS` on the **web service** (default 3, allowed 1 to 24; `1` = pull on every hourly call, as before).
- A pull is due when the last one started more than `INGEST_EVERY_HOURS` x 60 - 10 minutes ago (170 minutes for 3),
  or when the last one failed or never finished and started more than 45 minutes ago (it is retried at the next
  hourly call, not 3 hours later).
- Two calls at the same moment start one pull. If the gate itself breaks, the pull runs anyway.
- **To pull right now:** delete the document (`db.job_pull_state.deleteOne({ _id: "company-ingestion" })`); the next
  hourly call pulls. To see what happened last, read it: `last_status`, `last_started_at`, `last_ok_at`, `last_summary`.
- Every caller of the endpoint is gated the same way, including the validation environment's GitHub Actions workflow.

## Why reminders moved here

The separate `notcookedjobs-production-reminders` cron job (`crn-dak0tkqd0e5s73e26qvg`) was created without
its own `CRON_SECRET`, so it refused to call the endpoint and failed every hour with a failure e-mail.
Running reminders inside the job that already has a working secret removes the second secret and the second
scheduled service. The old job is suspended. It can be deleted from the Render dashboard; nothing depends on it.

## Checking it

- Render logs for the ingestion cron job: search for `SUMMARY`.
- Web service request logs: two `POST` lines per hour, `/api/cron/process-reminders` then
  `/api/cron/ingest-company-jobs`, both with status 200. Every third hour the ingestion call is a real pull
  (`[pull-schedule] claimed run ...`, `[company-source] ingestion roles {...}`); the other hours log
  `[pull-schedule] not due ...`.
- Tests: `npm run test:cron-ingest-company-jobs-production` (52 checks), `npm run test:job-pull-schedule` (the gate) and
  `npm run test:cron-process-reminders-production` (16 checks). Both run against a local mock server and
  never call production.
