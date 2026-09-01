# Round 20 (continued) — Atlas Progress + Clerk Blocker

Status: **Atlas partially prepared, nothing live yet. Clerk still
inaccessible from this browser session for a different reason than before.**
No secret, password, or key was displayed, generated, or requested in
chat at any point. No login was attempted on the user's behalf.

## Part 1 — MongoDB Atlas: IN PROGRESS, one manual click away

The user logged back into `cloud.mongodb.com` this round — confirmed live
(the "Project 0" overview loaded with the known "NotCookedJobs" cluster,
now at 146.04 MB / 512 MB, up from 68.99 MB in Round 17 — normal preview
growth, not a concern).

**What was actually created this round:**

1. **A brand-new Atlas project, `jobhunter_ai_prod_validation`**, created
   inside the same organization ("gaurav's Org - 2026-08-30") as Project 0
   — but a fully separate project, meaning a separate cluster list,
   separate database-user list, and separate network-access list from
   Project 0 (which holds preview's cluster). This is real isolation, not
   just a naming convention.
2. **Confirmed live, not assumed**: Project 0's own "Create cluster" flow
   offers only paid tiers (M30 $0.51/hr, M10 $0.08/hr, Flex from
   $0.011/hr) — no free option, because Project 0 already has one
   free-tier cluster. This is exactly why a second project was the right
   call, not a second cluster inside Project 0: the brand-new
   `jobhunter_ai_prod_validation` project's cluster-creation flow **does**
   offer a genuine **Free (M0)** tier — 512 MB storage, $0/hour, "free
   forever" — confirming the free-tier limit is per-project, not
   per-organization, and that this path needs no payment method at all
   (the account still has none on file).
3. Selected the **Free (M0)** tier and named the cluster
   `notcookedjobs-prod-validation`, in the Mumbai (ap-south-1) region
   (the free tier's own region, distinct from Project 0's Hyderabad
   region — not a meaningful difference for this validation purpose).

**Where it stopped**: clicking the final "Create Deployment" button did
not register in this automated browser session, despite five distinct
attempts (by element reference, by direct screen coordinate from a fresh
screenshot, after dismissing an unrelated Intercom chat widget that
opened once, and via keyboard). A direct check of the project's cluster
list afterward confirmed **nothing was created** — no partial or
duplicate cluster exists, so there's no cleanup needed. This is a genuine
browser-automation limitation in this specific page, not a safety stop —
no secret or password screen was ever reached.

**Exact action required from you**: the project and configuration are
already set up and waiting exactly as described above. Open
`cloud.mongodb.com` yourself, go to the `jobhunter_ai_prod_validation`
project → Clusters (it should already show the "Deploy your cluster"
screen with Free/M0 selected and the name `notcookedjobs-prod-validation`
if your session matches this one — if the form reset, just re-select Free
and re-enter that name), and click **Create Deployment** once yourself.
That one click is all that's left for the cluster itself.

**After the cluster exists** (still your action, since this is exactly
the password-generation step this round explicitly said never to
display): Atlas will prompt for a database user. Create one scoped to
this project only — suggested username `ncj_prod_validation_app`,
**Atlas's own "Autogenerate Secure Password" option**, role "Read and
write to any database" scoped down to the single database you'll create
(or "Built-in Role → Read and write to any database" if a
single-database scope isn't offered at creation time — either is fine
since this project contains nothing else). Copy the generated password
directly from Atlas's own one-time reveal screen into a safe place (or
straight into Render later) — I will not read, capture, or ask to see
that screen. Then add network access — "Allow access from anywhere"
(`0.0.0.0/0`) is the standard, pragmatic choice for a Render-hosted app
without a fixed outbound IP on the `starter` plan.

Tell me once the cluster and user exist and I'll take it from there:
confirming the connection string format is correct (without you ever
pasting the actual string into chat) and moving on to Render.

## Part 2 — Clerk: BLOCKED, differently than last time

This round, navigating to `https://dashboard.clerk.com` was **explicitly
denied by the browser pane's access control** ("navigation ... was denied
or failed") — not a sign-in page this time, an outright block before any
page loads. This happened consistently across a re-granted access request
and a brand-new tab, so it isn't a one-off glitch. This is a different,
harder blocker than Round 20's first half (which showed an ordinary
sign-in page) — it suggests this specific site may need to be approved
through a different path than the in-conversation access prompt, or may be
restricted at a level this session can't override.

**Nothing was inspected, nothing was created, no login was attempted.**

**Exact action required from you**: try opening `dashboard.clerk.com`
directly on the device running the Claude desktop app, in case it needs a
one-time approval click there that hasn't surfaced in this conversation.
If it's still unreachable from this browser pane after that, tell me and
I'll treat Clerk's Path B application creation as something you'll need to
do directly (I can still hand you the exact field-by-field values to enter
— name, sign-in method, allowed origins, redirect paths — all already
documented in `ROUND19_VALIDATION_ENVIRONMENT_PLAN.md`'s section D — even
without driving the browser myself).

## Parts 3–6 — unchanged from the first half of this round

Re-stating briefly since nothing changed: OpenAI/Gemini — still manual
input required, no key available in this sandbox. Generated secrets from
Round 19 — still valid, unused. Render variables status table — unchanged
from the first half of Round 20 (see `ROUND20_ATLAS_CLERK_PREP.md`),
except `MONGO_URL`/`DB_NAME` move from "WAIT (blocked on login)" to "WAIT
(one manual click away)" — a meaningfully closer state, not yet READY.
The Part 6 safety-guarantee proof does not depend on any of this and
remains fully verified.
