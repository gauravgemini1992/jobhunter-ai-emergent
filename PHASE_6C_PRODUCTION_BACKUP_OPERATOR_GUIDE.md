# Phase 6C — Production Backup Operator Guide

Status: **NOTHING IN THIS DOCUMENT HAS BEEN EXECUTED.** This guide is
written for **you** to run, entirely on your own machine, in a shell this
AI session has never had access to and never will. No production
credential has been given to this session, this chat, or any AI tool at
any point in producing this guide. No connection has been made to
Emergent's production MongoDB. Every command below is designed to be run
by a human operator, not by this session — this session cannot execute
`SOURCE_MONGO_URL`-bearing commands even if asked to, because it is never
given that value in the first place.

This document builds on, and does not override, `PHASE_6C_PRODUCTION_
BACKUP_PLAN.md` (the approved design — source/destination identity,
mechanism rationale, freshness/retention reasoning), `PHASE_6A_PRODUCTION_
DATA_MIGRATION_RUNBOOK.md` (collection classification, index plan),
`PHASE_6B_MIGRATION_TOOL.md` (the separate, later migration tool this
backup precedes and must not be confused with), `PRODUCTION_DATA_
MIGRATION_PLAN.md`, `PRODUCTION_CUTOVER_PLAN.md`, `PRODUCTION_ENV_
CONTRACT.md`, and `docs/DEPLOYMENT.md`. Where a step below depends on one
of those documents, it says so rather than re-deriving it. Three small
pieces of tooling were added specifically to support this guide —
`scripts/migration/preflight-source-identity.mjs` (a CLI you can run
directly — section E), `scripts/migration/disposable-restore-target.mjs`
(a throwaway local restore target — section I), and `scripts/migration/
verify-encrypted-field-integrity.mjs` (proves an encrypted field survived
the round trip without ever displaying it — section I); all three are new,
all three are described where they're used, and none of them connects to
anything beyond your own machine.

**Reinforcing a rule from earlier in this engagement, because it matters
enough to repeat**: this procedure must never create a synthetic user,
upload a synthetic resume, insert a fixture, or exercise any application
API against anything other than your own disposable local restore target
in section I. Every step that touches the real source (sections E, F, G,
H) is a read against MongoDB directly — never the application, never a
browser, never a login.

---

## A. Prerequisites

Before you start, make sure you have:

1. **A machine and shell you fully control**, that this AI session (or any
   AI tool) has no access to. This is where every command below runs —
   see section B for why and how.
2. **Network reachability from that machine to Emergent's production
   MongoDB** — whatever path already works today. If you can already
   reach it with `mongosh`/Compass/a driver from that machine, you're set.
3. **The real production `MONGO_URL` value**, already in your possession
   or retrievable from Emergent's own dashboard. It must never be pasted
   into this chat, this session, or any other AI tool at any point.
4. **MongoDB Database Tools** (`mongodump`/`mongorestore`) installed on
   *that* machine — checked in section C. This sandbox's own copy
   (verified this session at 100.18.0) isn't reachable from your machine
   and doesn't help you; install your own.
5. **Free disk space** for the archive. Per `PHASE_6A_PRODUCTION_DATA_
   MIGRATION_RUNBOOK.md`'s Phase 5 inventory, production held 2,652
   documents across 43 collections at last count — a lightly-used
   database. Expect an archive on the order of low tens of MB even with
   resume ciphertext included; a few GB of headroom is comfortable.
6. **This repository checked out**, with `node` available and
   dependencies installed (`yarn install`) — needed for section E's
   identity check, section G/I's use of `verify-migration.mjs`, and
   section I's disposable restore target.
7. **NOT required: `RESUME_ENCRYPTION_KEY`.** This backup never decrypts
   anything (`PHASE_6C_PRODUCTION_BACKUP_PLAN.md` section E) — do not
   enter it anywhere in this procedure, and do not go looking for it as
   part of this task.
8. **A decided, private, access-restricted storage location** for the
   finished archive. Per `PHASE_6C_PRODUCTION_BACKUP_PLAN.md` section G:
   a dedicated, encrypted-at-rest object store only you control — for
   example a separate, clearly-named prefix in this project's existing
   Cloudflare R2 account (e.g. `ncj-production-backups/`, kept apart from
   the recordings bucket), or any equivalent bucket/directory you already
   control. **This guide does not create, provision, or subscribe to
   anything on your behalf** — if you intend to use R2 (or S3, or GCS),
   assume nothing is set up yet and configure the bucket/prefix and its
   access credentials yourself, outside this session, before section J.
   Whatever you choose:
   - it must not be reachable by anyone but you (no public bucket, no
     broadly-shared link, never handed to this agent as a standing
     credential);
   - it should have server-side encryption at rest enabled (or, if using
     a plain directory instead of a cloud bucket, keep it on encrypted
     disk with restricted filesystem permissions);
   - keep the archive for at least the full `PRODUCTION_CUTOVER_PLAN.md`
     observation window (7 days post-cutover, minimum) plus a margin — a
     reasonable default is 30 days after cutover is confirmed stable;
   - keep a second copy somewhere independent (e.g. your local machine's
     encrypted disk *and* the remote bucket) until you've confirmed the
     remote copy's checksum matches — don't delete the only other copy
     the moment the first upload finishes.

---

## B. Secure environment preparation

Everything below runs **on your machine, in a shell only you control.**
This session must never run these commands for you and never will —
that's the point of this being an operator guide rather than something
executed here.

```bash
# A working directory OUTSIDE any git checkout — so there is never a risk
# of the archive or its checksum manifest being swept up by a future
# `git add -A` out of habit.
mkdir -p ~/ncj-production-backups
cd ~/ncj-production-backups
```

Section D uses a small, permission-locked config file rather than typing
the credential into a command line — that's the primary defense against
both shell-history and process-listing exposure, and it's what this guide
relies on rather than shell configuration tricks. If you additionally want
to disable history for this terminal session as a belt-and-suspenders
measure, `set +o history` (bash) before section D and `set -o history`
after is harmless, but is not a substitute for section D's method.

---

## C. MongoDB Database Tools verification

```bash
mongodump --version
mongorestore --version
bsondump --version
```

Expect a `100.x.x` version string from all three — `bsondump` ships in the
same Database Tools package as `mongodump`/`mongorestore` and isn't used
until section I, but it's worth confirming now while you're already
checking. `zcat` (used alongside it in section I) is a standard part of
any Linux/macOS install and essentially never needs a separate check. If
any of the three is not found:

- **Do not** install from a random third-party package or an apt
  repository of unknown provenance.
- Download the official build directly from MongoDB's own site:
  <https://www.mongodb.com/try/download/database-tools> — pick the
  package matching your OS/architecture, install it, and re-run the
  version check above.
- This session independently verified (2026-09-05, official CDN
  download) that Database Tools 100.18.0 supports MongoDB server versions
  4.2 through 9.0 — wide enough that whatever server version actually
  backs Emergent's `MONGO_URL` almost certainly falls inside it, though
  that has not been confirmed, since this session has never connected to
  it.
- If your installed tools are an old 3.x-generation build (bundled years
  ago with a local MongoDB Community Server install, for example),
  download a current one from the link above instead of relying on it —
  every flag this guide uses (`--gzip`, `--config`, `--nsInclude`/
  `--nsFrom`/`--nsTo`, `--dryRun`) is confirmed present in 100.18.0 and
  standard across the 100.x line, but may be missing or different in a
  very old tool.

---

## D. Secure credential entry

**The real production MongoDB credential must never be given to this
session, this chat, or any AI tool — you run every command in this
section and the next yourself, on your own machine.**

Both `mongodump` and `mongorestore` accept a `--config=<file>` option
(confirmed this session via `mongodump --help` / `mongorestore --help`)
that reads connection details from a file instead of a command-line flag.
This is the method this guide uses, because it is the only one of the
options considered that avoids **both** of the exposure channels a
credential can leak through on a shell: command-line arguments (visible
to anyone on the machine who can run `ps aux` or read `/proc/<pid>/
cmdline` while the command is running) and shell history (`~/.bash_
history` / `~/.zsh_history`, which record commands as typed).

```bash
cd ~/ncj-production-backups
```

Open a new file named `source.mongodump.yaml` in a text editor of your
choice (nano, vim, VS Code — whatever you'd normally use). **Do not**
create it with a shell command that has the URI as a literal argument
(e.g. `echo "uri: ..." > file`) — that defeats the purpose by putting the
value in history anyway. Typing it directly into an editor avoids that.
Put exactly this in the file, with your real value in place of the
placeholder:

```yaml
uri: "mongodb://REPLACE_WITH_YOUR_REAL_SOURCE_MONGO_URL"
```

Save, close the editor, then lock the file down immediately:

```bash
chmod 600 source.mongodump.yaml
```

This same file is also what sections E and G read from directly — the
production credential lives in exactly this one permission-locked place
for the entire procedure, and is never typed into a command line or a
shell prompt again after this section. Section F refers to it as
`./source.mongodump.yaml` because section F's commands already `cd
~/ncj-production-backups` first; sections E and G run from your repository
checkout instead, so they reference it by the absolute path
`$HOME/ncj-production-backups/source.mongodump.yaml` — use `$HOME`, not
`~`, inside those commands (see section E for why).

Never copy this file anywhere else, never rename it into anything that
might get backed up or synced automatically, and never `git add` it (it's
outside the repo anyway, per section B). Delete it once you're fully done
with sections E through I:

```bash
rm -f source.mongodump.yaml
```

**Why not `export SOURCE_MONGO_URL=... && mongodump --uri="$SOURCE_MONGO_
URL"`, which `PHASE_6C_PRODUCTION_BACKUP_PLAN.md` section C shows?** That
pattern keeps the value out of shell *history* (bash records the literal
text `--uri="$SOURCE_MONGO_URL"`, not its expanded value) but does **not**
keep it out of the *process listing* — by the time `mongodump` actually
runs, its argv already contains the fully expanded string, which `ps aux`
(or `/proc/<pid>/cmdline`) shows to anyone else who can run that on the
same machine, for as long as the dump takes. On a personal, single-user
laptop this residual risk is small; the `--config` file above avoids it
entirely regardless, which is why this guide uses it as the primary
method. If your installed tools are old enough to lack `--config`, the
fallback is:

```bash
# FALLBACK ONLY if --config is unavailable. Reads the value without
# echoing it to the screen or writing it into shell history — but still
# carries the ps-aux exposure window described above for the duration of
# the mongodump/mongorestore command itself.
read -s -p "Paste production MONGO_URL, then press Enter (hidden): " SOURCE_MONGO_URL
echo
export SOURCE_MONGO_URL
```

Whichever method you use: never type the value directly as a literal
`--uri=mongodb://user:pass@...` argument, never put it in a script that
gets logged anywhere, and never screenshot a terminal that has it visible.

---

## E. Source identity verification

Before running `mongodump` for real, run the connection-free check this
engagement already built and tested (18/18 passing,
`scripts/migration/smoke-test-preflight-identity.mjs`) against your real
values — reading straight from the same config file section D already had
you create, so the credential is never typed into this command or set as
a literal shell value at all:

```bash
cd /path/to/your/checkout/of/jobhunter-ai-emergent
yarn backup:check-source-identity \
  --config=$HOME/ncj-production-backups/source.mongodump.yaml \
  --db=monorepo-init-1-jobhunter_ai
```

`preflight-source-identity.mjs` now accepts this `--config=<file>` flag
(the same one-line `uri: "..."` format `mongodump`/`mongorestore` already
use) precisely so this check never needs its own copy of the credential —
it reads the `uri:` line straight out of the file and never prints it
back. On failure it reports only a reason code plus a non-secret hostname
or database name (see the list below); on success, only `[PASS]`. This
check still never touches the network and never writes the value
anywhere — it's pure string/URL parsing against whatever `--config`
points at, exactly as before, just without ever needing an environment
variable holding the real value.

Use `$HOME/...` here, not `~/...`: unlike the bare `cd
~/ncj-production-backups` in section B (where the tilde is the very first
character of its own argument and bash expands it normally), a tilde
inside a `--flag=~/path`-style argument like `--config=~/...` is **not**
reliably expanded by bash — it can end up passed through literally,
producing a broken, non-existent path. `$HOME` is an ordinary variable
expansion and works correctly in every argument position, so this guide
uses it consistently anywhere a path appears inside a `--flag=value`.

(The script still also accepts `SOURCE_MONGO_URL`/`SOURCE_DB_NAME`
environment variables, kept for scripting/testing convenience — but this
guide no longer instructs setting the real value that way for this step,
now that `--config` avoids the credential ever appearing directly in this
command, in this shell's environment, or in your history.)

Expect: `[PASS] Source identity check passed...`. **If you see `[FAIL]`
for any reason, stop — do not proceed to section F.** What each reason
means:

- `MISSING_URI` / `MALFORMED_URI` — `SOURCE_MONGO_URL` isn't set, or
  isn't a valid `mongodb://`/`mongodb+srv://` URI. Fix the value.
- `LOCALHOST_URI` — it resolves to localhost/127.0.0.1. You've pointed
  this at your own machine, not at Emergent.
- `MISSING_DB_NAME` — `SOURCE_DB_NAME` isn't set.
- `KNOWN_NON_SOURCE_DB_NAME` — the database name is `jobhunter_ai_prod`,
  `jobhunter_ai_preview`, or `jobhunter_ai_prod_validation` — one of this
  engagement's *other* databases, never the backup source. You have the
  wrong URI or the wrong database.
- `AMBIGUOUS_DB_NAME` — the URI itself carries a path-style database name
  that disagrees with `SOURCE_DB_NAME`. Work out which one is actually
  intended before proceeding — don't guess.
- `WRONG_DB_NAME` — the database name is something other than
  `monorepo-init-1-jobhunter_ai`. If you're confident this is genuinely
  correct, reconcile that with every other document in this engagement
  before proceeding, rather than overriding it.

This proves the URI's *shape* is right. It does not prove the credential
works or that Emergent is reachable — that's proven for the first time
when `mongodump` actually runs in section F.

---

## F. Read-only backup command

This is a read against the source only. Nothing about it writes to
Emergent, and it writes to nowhere but the directory you specify below.

```bash
cd ~/ncj-production-backups

TIMESTAMP=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP_DIR="./ncj-production-backup-${TIMESTAMP}"

{ echo "Backup started (UTC): $(date -u -Iseconds)"; echo "Target dir: $BACKUP_DIR"; } >> backup.log

mongodump \
  --config=./source.mongodump.yaml \
  --db="monorepo-init-1-jobhunter_ai" \
  --gzip \
  --out="$BACKUP_DIR" \
  2>&1 | tee -a mongodump-output.log

echo "Backup finished (UTC): $(date -u -Iseconds)" >> backup.log
```

No `--collection` filter and no `--excludeCollection` — every collection
in the source is captured, including the ones classified `REGENERATE`
(`ats_report_cache`, `ingested_company_jobs`, `company_source_sync_
state`) and `SKIP` (`activity`, `jobs`, `mock_interview_sessions`,
`resume_analyses`) that the *migration* tool will never touch. This
backup is disaster-recovery insurance for the whole database, deliberately
broader than what will eventually be migrated (`PHASE_6C_PRODUCTION_
BACKUP_PLAN.md` section D).

`mongodump` prints a line per collection as it finishes, ending in a
document count (e.g. `done dumping monorepo-init-1-jobhunter_ai.resumes
(12 documents)`) — `mongodump-output.log` now has the full transcript for
section G. `backup.log` has the timestamps and target directory name —
neither file contains a credential (the config file is never printed by
`mongodump`, and neither log captures it).

**If this exits non-zero, or logs an error for any collection: stop.**
Do not proceed to storage or restore-testing with a partial dump — see
section K.

---

## G. Backup integrity verification

Two independent layers, matching `PHASE_6C_PRODUCTION_BACKUP_PLAN.md`
section F:

**1. Counts, cross-checked against a fresh, independent read of the live
source.**

This step uses `scripts/migration/verify-migration.mjs` — the same
already-tested, read-only tool trusted throughout this engagement. That
file's own header requires its connection to come from a plain
`SOURCE_MONGO_URL` environment variable, and half a dozen other documents
across this engagement rely on it as the stable, already-tested tool — so
rather than add a `--config` flag and a new file-reading code path to it
(a change to shared, trusted tooling that this specific step doesn't
actually need), this guide gets the same safety property a different way:
pull the value out of the same config file from section D with a command
substitution, so the only thing you type — the only thing that reaches
your shell history — is the extraction logic, never the value itself:

```bash
cd /path/to/your/checkout/of/jobhunter-ai-emergent
SOURCE_MONGO_URL=$(grep '^uri:' "$HOME/ncj-production-backups/source.mongodump.yaml" | sed -E 's/^uri: *"?//; s/"?$//') \
SOURCE_DB_NAME="monorepo-init-1-jobhunter_ai" \
yarn migration:verify
```

`SOURCE_MONGO_URL` here is a prefix assignment — it exists only inside
this one command's environment, never exported into your shell for later
commands to inherit. For the life of that one process it's exposed the
same way section D's config file already is (readable only by your own
user or root, via `/proc/<pid>/environ`), never via `ps aux`'s
command-line listing the way a literal `--uri=...` argument would be, and
it never touches shell history because the text you actually typed never
contained the real value — only the `grep`/`sed` extraction of it.

This runs in **source-only audit mode** (no `DEST_*` configured, so
`--i-understand-this-reads-production-data` is not required — that flag
is only enforced once a destination is also configured). It prints
per-collection document counts, ownership counts, and orphan/duplicate
counts. Compare its per-collection counts, one by one, against what
`mongodump` itself reported in `mongodump-output.log`.

**A mismatch is a stop condition** (section K) — though note the honest
caveat `PHASE_6C_PRODUCTION_BACKUP_PLAN.md` section L already makes: a
small, explainable difference can happen if real user writes landed on
production between the two reads (this is a live site, not a frozen one)
— that's not itself alarming, but the fix is to re-run the backup, not to
wave away an unexplained difference.

**2. Checksums, independent of MongoDB entirely.**

```bash
cd ~/ncj-production-backups

find "$BACKUP_DIR" -type f -exec sha256sum {} \; > "${BACKUP_DIR}.sha256manifest"

tar czf "${BACKUP_DIR}.tar.gz" "$BACKUP_DIR"
sha256sum "${BACKUP_DIR}.tar.gz" > "${BACKUP_DIR}.tar.gz.sha256"

# Verify immediately, don't just trust that generation succeeded:
sha256sum -c "${BACKUP_DIR}.tar.gz.sha256"
```

The manifest and the archive-level checksum contain only file paths and
hashes — no PII, safe to keep alongside the archive or share with a
reviewer. **Re-run the final `sha256sum -c` check again after moving the
archive to its storage location (section A/J)** — that's the one that
actually proves the copy in storage is byte-identical to what you just
produced, not just that generation worked locally.

---

## H. Backup inventory verification

Confirm the archive is structurally complete without reading any document
content:

```bash
cd ~/ncj-production-backups

# List what's inside without extracting anything
tar tzf "${BACKUP_DIR}.tar.gz" | sort

# Count collections captured (each real collection produces a
# <name>.bson.gz + <name>.metadata.json.gz pair)
tar tzf "${BACKUP_DIR}.tar.gz" | grep -c '\.metadata\.json\.gz$'
```

Cross-check the collection-name list against the 43-collection inventory
in `PHASE_6A_PRODUCTION_DATA_MIGRATION_RUNBOOK.md` section 4 (every
`MUST_MIGRATE`, `GLOBAL_CONFIG`, `OPTIONAL`, `EMPTY_PROVISION_ONLY`,
`REGENERATE`, and `SKIP` collection should appear — an unfiltered backup
includes all of them, unlike the eventual migration subset). It's fine,
and expected, if production has grown a collection or two beyond that
count since Phase 5 (a live site keeps changing) — it is **not** fine if
a collection from that list is simply missing.

Metadata (index definitions, collection options) is safe to read directly
— it never contains a document's field values:

```bash
zcat "$BACKUP_DIR"/monorepo-init-1-jobhunter_ai/payment_events.metadata.json.gz | head -40
```

(Worth spot-checking `payment_events` specifically — `uniq_eventId` is
the one unique index in this entire schema, per `PHASE_6A_PRODUCTION_
DATA_MIGRATION_RUNBOOK.md` section 20.)

**Do not** run `bsondump` or anything else that would print a `.bson.gz`
file's actual document contents to your terminal as part of this section
— counts and metadata are all it needs.

---

## I. Disposable restore test

**Never** restore into `jobhunter_ai_prod`, **never** into `monorepo-
init-1-jobhunter_ai` (the source itself), **never** into any
Render-connected database. Use the disposable local target built this
round for exactly this purpose — the same `mongodb-memory-server`
mechanism this repo's own migration-tool test suite already relies on,
reachable only from your own machine, gone completely the moment you stop
it.

```bash
# Terminal 1 — start it and leave it running
cd /path/to/your/checkout/of/jobhunter-ai-emergent
yarn backup:disposable-restore-target
```

It prints a local connection URI (something like
`mongodb://127.0.0.1:PORT/`) and idles until you press Ctrl+C.

```bash
# Terminal 2 — restore into it
cd ~/ncj-production-backups
mongorestore \
  --uri="<paste the URI Terminal 1 printed>" \
  --gzip \
  --nsInclude="monorepo-init-1-jobhunter_ai.*" \
  --nsFrom="monorepo-init-1-jobhunter_ai.*" \
  --nsTo="ncj_restoretest_dryrun.*" \
  "$BACKUP_DIR/"
```

**The trailing `/` and using the top-level `$BACKUP_DIR` — not a
per-database subdirectory inside it — matter.** This engagement's own
rehearsal (`PHASE_6C_PRODUCTION_BACKUP_PLAN.md` section N) caught exactly
this mistake once already: pointing `mongorestore` at the per-database
subdirectory instead of the top-level dump directory makes it silently
skip every file ("don't know what to do with file ... skipping") and
restore zero documents, because it needs the enclosing directory to infer
the source namespace. The command above is already correct as written.

Then, still in Terminal 2, run the same trusted tool against the restored
copy:

```bash
SOURCE_MONGO_URL="<the same local URI from Terminal 1>" \
SOURCE_DB_NAME="ncj_restoretest_dryrun" \
yarn migration:verify
```

Compare its counts against section G's — they should match exactly.

**Encrypted and other sensitive fields — verify without ever displaying
them.** Treat resume text, interview transcripts, encrypted ciphertext,
emails, and phone numbers as sensitive data even in their encrypted form
and even on this disposable copy — encryption changes who can read a
value, not whether it should be printed to a terminal or a log. This
guide does not ask you to eyeball a ciphertext value directly (with
`mongosh` or anything else, and this is why section H also tells you not
to run `bsondump` against a raw dump file). Instead, run the new tool
built for exactly this check:

```bash
yarn backup:verify-encrypted-field \
  --dump-file="$BACKUP_DIR/monorepo-init-1-jobhunter_ai/resumes.bson.gz" \
  --restored-uri="<the same local URI from Terminal 1>" \
  --restored-db=ncj_restoretest_dryrun \
  --collection=resumes \
  --field=encrypted_text
```

This finds the first `resumes` document with a non-empty `encrypted_text`
in the dump file itself — not a second read of the real source, since
what this step needs to prove is specifically "did mongodump/mongorestore
round-trip this value correctly," and comparing the dump against the
restored copy proves exactly that without a second connection to Emergent
— computes a SHA-256 hash of the value on each side, and prints only the
document's `id`, the two hashes, and `[PASS] ... MATCH` or `[FAIL] ...
MISMATCH`. The ciphertext itself is never printed, logged, or written
anywhere by this tool: a SHA-256 hash reveals nothing about the value it
was computed from, so two matching hashes prove byte-for-byte equality
without ever exposing the content, encrypted or not. No decryption
happens anywhere in this check, and `RESUME_ENCRYPTION_KEY` is never
read, needed, or relevant here (section A item 7).

If the first `resumes` document in your archive happens not to have a
populated `encrypted_text` (an older or unusual record), point
`--collection`/`--field` at any other collection/field you want the same
proof for instead — the tool takes both as arguments rather than assuming
`resumes` specifically.

`_id` and the application-level `id` field are not sensitive — spot-check
those directly with `mongosh "<local URI>"` on this disposable copy if
you want a second, manual confirmation that documents carried over. It's
only sensitive field *values* — ciphertext, resume text, transcripts,
contact details — that this guide keeps out of your terminal and out of
any log.

When satisfied, go back to Terminal 1 and press Ctrl+C — it tears the
disposable instance down completely; nothing from it persists anywhere.

---

## J. Final backup acceptance criteria

The backup is accepted only if every item below is genuinely true — not
assumed:

- [ ] `mongodump` (section F) exited successfully, no per-collection error
- [ ] `${BACKUP_DIR}.tar.gz` exists and is non-zero size
- [ ] SHA-256 manifest generated (section G)
- [ ] SHA-256 verified — `sha256sum -c` actually run and passed, both
      locally and again after moving the archive to storage (section G)
- [ ] All expected collections accounted for (section H)
- [ ] The archive can be inspected (listed, metadata read) without error
      (section H)
- [ ] The disposable restore succeeded (section I)
- [ ] Document counts reconcile — `mongodump`'s own counts, `yarn
      migration:verify` against the live source, and `yarn migration:
      verify` against the restored copy all agree (sections G/I)
- [ ] `_id` preservation spot-checked and passes (section I)
- [ ] Application-level `id` preservation spot-checked and passes
      (section I)
- [ ] Encrypted-field integrity verified and passes — `yarn
      backup:verify-encrypted-field` reports `[PASS] ... MATCH` (section
      I); the ciphertext itself was never displayed anywhere
- [ ] Indexes/metadata present as expected on inspection (section H)
- [ ] No credential or PII appears anywhere in your terminal scrollback,
      log files, or the manifest/checksum files themselves
- [ ] The archive and its checksums are in the secure storage location
      decided in section A — not left only on a laptop's local disk
- [ ] The disposable restore-test instance (Terminal 1) has been torn down

**If any item above is false: the backup is not complete.** Re-run the
failed step, or stop and reassess per section K. Do not proceed to
section M on a partially-satisfied list.

---

## K. Troubleshooting / stop conditions

- **`mongodump: command not found` / `mongorestore: command not found`**
  — see section C. Install the official Database Tools; don't substitute
  an ad hoc alternative.
- **`preflight-source-identity` reports `[FAIL]`** — see section E's
  specific reasons. Do not run `mongodump` until it reports `[PASS]`.
- **`mongodump` exits non-zero, or logs an error for a specific
  collection** — stop. Do not proceed to storage or restore-testing with
  a partial dump. Common causes: a transient network blip (safe to just
  re-run the whole dump — it's read-only and cheap at this data volume),
  an authentication failure (re-check the value inside `source.mongodump.
  yaml` directly in an editor, without ever pasting it anywhere to "show"
  the error), or a database-user permissions issue that may need
  Emergent-side investigation.
- **`mongodump`'s count for a collection doesn't match `yarn migration:
  verify`'s live count (section G)** — can legitimately happen if real
  user traffic wrote to production between the two reads. Re-run the
  backup; don't proceed on an unexplained difference.
- **A checksum fails after moving the archive to storage** — stop. Do not
  restore-test or trust an archive whose checksum doesn't match. Re-copy
  from your local machine and re-verify before doing anything else with
  it.
- **`mongorestore` reports "don't know what to do with file ... skipping"
  and 0 documents restored** — you've pointed it at the wrong directory
  level; see section I's note. Use the top-level `$BACKUP_DIR`, not a
  subdirectory inside it.
- **The disposable restore's counts don't match section G's** — stop.
  Treat the archive as unproven. Re-run the backup from scratch and
  repeat sections G–I.
- **You suspect the credential was exposed anywhere** (a shared/recorded
  terminal, a log file that left your machine, etc.) — stop this
  procedure, and rotate `MONGO_URL` at your own pace once able to. Treat
  this as independent of whether the backup itself technically succeeded.
- **In every case above**: production needs no remediation — `mongodump`
  never risked it, and nothing in this guide ever writes to Emergent,
  Atlas, or any real database. The only consequence of any failure here
  is redoing the backup.

---

## L. What must NOT be done

- Do not run `node scripts/migration/migrate.mjs stage`, `promote`, or
  `reconcile-config` as part of this procedure — those write to a
  destination and belong to Phase 6D, a later, separately-authorized
  phase, not this one.
- Do not restore this backup into `jobhunter_ai_prod`,
  `jobhunter_ai_preview`, `jobhunter_ai_prod_validation`, or
  `monorepo-init-1-jobhunter_ai` (the source itself) — only into the
  disposable target in section I.
- Do not modify Emergent, Render, Clerk, or DNS at any point in this
  procedure.
- Do not put `SOURCE_MONGO_URL`, or any other credential, into: this
  chat, any AI tool, a `--uri=`/`--password=` command-line flag, a
  committed file, a screenshot, or a log that leaves your own machine.
- Do not create synthetic users, upload synthetic resumes, insert any
  fixture, or make any application API call against anything other than
  the disposable restore target in section I — reinforcing the standing
  rule against test-data contamination from earlier in this engagement.
  Every check that touches the real source (sections E/F/G/H) is a direct,
  read-only MongoDB read — never the application, never a browser.
- Do not decrypt anything, read `RESUME_ENCRYPTION_KEY`, or attempt to
  prove encryption-key parity as part of this procedure — out of scope
  here (`PHASE_6C_PRODUCTION_BACKUP_PLAN.md` section E) and left for a
  later, separate check.
- Do not delete, rename, or modify anything at the source — every command
  in this guide that touches Emergent is a read.
- Do not treat a "probably fine" result as acceptance — section J is
  exhaustive on purpose.

---

## M. Exact handoff to Phase 6D

1. Finishing this backup is **not**, by itself, authorization to migrate
   anything. Do not run any Phase 6D command (`migrate.mjs` in any write
   mode) as a "natural next step."
2. Once section J's checklist is fully satisfied, report the results
   (archive filename, size, checksum — all safe to share, none of it is
   PII — collection count captured, and any anomaly noted along the way)
   to whoever is reviewing this work.
3. Phase 6D (production data migration, using the already-built, already-
   tested `migrate.mjs` — `PHASE_6B_MIGRATION_TOOL.md`) begins only after
   that review, and only on the same kind of explicit, separate
   authorization this backup itself required — never inferred from this
   backup's success.
4. Keep the archive in its secure storage location (section A/J). Phase
   6D does not consume or delete it — it remains the disaster-recovery
   artifact `PHASE_6C_PRODUCTION_BACKUP_PLAN.md` sections G/J describe,
   independent of whatever the migration tool does next.

---

**This document itself does not execute anything.** Producing it involved
no connection to Emergent, no connection to any Atlas cluster, and no
credential of any kind reaching this session. Whether the backup it
describes has actually been run, and with what result, is for the
operator following it to know and report — not something this session can
observe or verify from here.
