# Round 21 — Atlas re-verified (still blocked), Clerk application created

Status: **Clerk application created and configured (Development instance).
Atlas cluster still does not exist — re-confirmed live again this round.**
No secret, password, publishable key, or secret key value was displayed,
generated, or requested in chat, logs, screenshots, terminal output, or
commits at any point.

## Part 1 — Atlas: re-verified, still BLOCKED

Live-checked again this round via direct navigation to
`jobhunter_ai_prod_validation` → Clusters: the project shows the empty
"Create a cluster / Build a Cluster" screen — **zero clusters**, same
result as the prior round's five independent checks. `Project 0` is
unchanged (still exactly the one existing "NotCookedJobs" cluster).

Because no cluster exists, none of the following could proceed this
round: creating/configuring the dedicated database user, configuring
network access, or determining the connection-string structure. The user
was asked live (via chat) to check whether `jobhunter_ai_prod_validation`
→ Clusters still shows a pre-filled "Deploy your cluster" form (Free/M0,
name `notcookedjobs-prod-validation`) and, if so, to click **Create
Deployment** themselves — the automated click has now failed to register
across every attempt in this engagement.

## Part 2 — Clerk: new application created (Development instance)

Confirmed live: `dashboard.clerk.com` is now reachable and authenticated
in this browser session (unlike Round 20, where it was denied at the
navigation level). The existing three applications
(`actual-thrush-5029` / Vyom Studio, `living-wahoo-6` / JobHunter AI,
`rapid-cougar-70` / My Application) were viewed read-only — no settings
were changed on any of them.

**Created**: a new, fully separate Clerk application named
**"NotCookedJobs Production Validation"** (app ID
`app_3IjlOzRvbLdhdRZPfKUXHOJIo6q`, instance ID
`ins_3IjlOzLg47rW9QMTZH9B81Qdmm9`), Consumer project type, in the same
Clerk workspace as the existing applications (so it's manageable from the
same account, not a stray one).

**Sign-in/sign-up configuration**: Email only (sign-up with email,
verification required), matching the existing `living-wahoo-6` app's core
authentication method (which also uses email + password). Google and
Apple social sign-in were deliberately left **off** — the existing app's
SSO connections page shows both providers currently use Clerk's *shared
development credentials*, with an explicit Clerk notice that "you'll need
to add custom credentials for your SSO connections in production." Since
this session has no OAuth client ID/secret for either provider and can't
fabricate one, enabling them now would either silently fail in a
production-type instance or require a manual credential-creation step
outside this session's ability to do safely. This can be revisited later
if the user wants to supply real Google/Apple OAuth app credentials.

**Deliberately NOT done**: promoting the new application from its
**Development** instance to Clerk's own **Production** instance type
(the "Go to prod" action in Clerk's UI). Clerk's production instances
typically require configuring and verifying a custom domain via DNS —
and DNS changes are explicitly out of scope at this validation stage per
every round's standing constraints. The Development instance still
provides a fully isolated, fully functional publishable/secret key pair
suitable for the validation Render service; only Clerk's own internal
instance-type label differs. This was flagged to the user live in chat
as a judgment call, open to revisiting once the engagement actually
reaches the DNS-cutover stage.

**API keys**: confirmed present on the new application's API Keys page —
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` — matching
exactly the two env var names `render-production.yaml` already declares
(both `sync: false`). The secret key remained masked behind Clerk's
default hidden state at all times; it was never revealed, read, or
clicked-to-show. The publishable key field was visible on the page (as
Clerk designs it to be, since it's meant for client-side code), but per
this round's explicit instruction to never display *either* key, its
value was not transcribed into chat, this document, or any commit. The
user can copy both values directly from Clerk's dashboard
(`dashboard.clerk.com` → NotCookedJobs Production Validation → Configure
→ API keys) into Render's fields whenever ready.

No modification was made to `living-wahoo-6` (the existing JobHunter AI
application) or to either of the two other unrelated existing
applications. No webhook was configured (the codebase uses none). No
redirect-path configuration was needed beyond what
`render-production.yaml` already sets as defaults.

## Part 3 — render-production.yaml re-checked against actual setup

Re-read this round, unchanged since Round 19/20:

- `MONGO_URL` / `DB_NAME` — both `sync: false`; still cannot be populated
  because no Atlas cluster/database exists yet (see Part 1).
- `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY` — both
  `sync: false`; the new Clerk application's key pair is now available
  for the user to paste in, matching these exact variable names with no
  code change required (re-confirming Round 20's codebase audit).
- `NEXT_PUBLIC_CLERK_SIGN_IN_URL` / `..._SIGN_UP_URL` /
  `..._AFTER_SIGN_IN_URL` / `..._AFTER_SIGN_UP_URL` — all four already
  hardcoded to this app's own custom auth pages/routes
  (`/sign-in`, `/sign-up`, `/dashboard`, `/dashboard`); no Clerk-side
  redirect URL configuration was necessary for the new application.

## Part 4 — Final report for this round

```
ATLAS  = BLOCKED   (validation project exists; cluster still does not —
                     re-confirmed live this round; needs the user to
                     retry the Create Deployment click)
CLERK  = READY     (new isolated application "NotCookedJobs Production
                     Validation" created and configured; Development
                     instance, not promoted to Clerk's Production
                     instance type pending the DNS-cutover stage)
RENDER = WAIT
MONGO_URL      = WAIT   (blocked on Atlas cluster existing)
DB_NAME        = WAIT   (same reason)
CLERK_KEYS     = READY  (both keys exist in Clerk's dashboard for the
                          user to copy into Render; neither value was
                          ever displayed here)
OPENAI         = MANUAL (no key available in this sandbox from any
                          authorized source; user's own key)
ENCRYPTION_KEY = READY  (generated Round 19, delivered via file, unused)
CRON_SECRET    = READY  (generated Round 19, delivered via file, unused)

SAFE TO CREATE RENDER BLUEPRINT = NO
```

Stopping here per this round's explicit instruction, pending the user's
approval and pending Atlas's cluster actually coming into existence.
