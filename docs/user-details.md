# Who has signed in: the user record, the welcome step and the consent record

Release 15. Until now the app kept no list of its own people: the sign-in provider (Clerk) knew who had signed up, and the app only held
data under their Clerk id. This release gives the app its own record of everyone who signs in, so the details can be used later, and it
records, with a date, what each person agreed to.

## What is stored

One document per signed-in person in the `users` collection, keyed by their Clerk id (`clerk_id`, a unique index, so a first sign-in
racing itself is still one record).

| Field | What it holds |
| --- | --- |
| `email` | Their email address from Clerk, lower case. |
| `signin_name` | The name Clerk holds. It is never shown as if the person confirmed it. |
| `full_name` | Only what the person typed or confirmed in the welcome step or in Settings. `null` until then. |
| `phone` | Mobile number, required, saved as `+` and digits (E.164). It is asked in the welcome step and can be changed, but not cleared, in Settings. `null` only for a person recorded before it was required (or added by the backfill below), who is asked for it once. |
| `first_seen_at`, `last_seen_at`, `createdAt`, `updatedAt` | When we first saw them, last saw them, created and last changed the record. |
| `visit_count` | Separate visits: a new visit is counted when they come back after at least 30 minutes away. |
| `source` | `app` (they opened the app) or `clerk_backfill` (added later by the admin action below). |
| `terms` | `{ version, accepted_at }`: the version of the Terms and Privacy text they ticked, and when. `null` until they do. |
| `profile_completed_at` | When the welcome step was finished. |
| `offers_consent` | `{ granted, at, wording_version, source }`: their answer about offers by email. `granted` is `false` until they say yes. |

The profile photo is not stored here: it is kept by Clerk (see "The profile photo" below).

Every agreement and every offers answer is also appended to `user_consent_events` (`clerk_id`, `kind` = `terms` or `offers`, `granted`,
`version`, `source`, `at`). That collection is only ever added to. A row is written only when something really changed, and the write is
conditional, so pressing Continue twice or using two tabs cannot log an answer twice.

Writes to the visit fields are throttled: at most one small write every ten minutes per person.

## The welcome step

`packages/ui/welcome/WelcomeGate.jsx`, mounted once in `app/(dashboard)/layout.jsx`. It opens only when the server says the person still
owes it (`needs_welcome`: no confirmed full name, no mobile number, or no agreement to the current `TERMS_VERSION`; the rule is
`needsWelcome()` in `services/users/user-profile.service.js`, and the admin "welcome step pending" view repeats it as a database query,
`WELCOME_PENDING` in `services/users/admin-user-data.js`: change them together). Opening the app is also what records the visit
(`GET /api/me/profile`).

- Full name: required, letters with spaces, hyphens, apostrophes and dots. Single-word names are allowed.
- Mobile number: required, with country code, checked and stored as +E.164. The server refuses a missing number in the welcome step and
  in Settings alike (`cleanPhone()` in `services/users/profile-validation.js`), so it cannot be skipped or cleared by calling the API
  directly. The number is not verified (no SMS or one-time code); it is only checked for a plausible shape.
- Terms and Privacy tick: required.
- "Send me occasional offers and product news by email": optional, and never ticked for the person. (`OFFERS_DEFAULT_TICKED = false`.)
  A person's own earlier answer is kept if they come back to the step.
- The person cannot close it with Escape or by clicking outside. They finish it, sign out, or, if saving fails, carry on for this page
  view only (it comes back the next time).
- It fails open: if the profile request fails or hangs, nothing is shown and nobody is locked out.

Order on a first visit: the welcome step, then the opening animation (`BootSequence`), then the guided tour. The shared signal in
`packages/ui/welcome/welcome-state.js` (read with `useWelcomeClear()`) is how the animation and the tour know to wait. The reason for
this order is that the Terms are agreed to before the animation's own first save of a career profile.

Everyone who signed in before this release sees the step once, on their next visit.

On 7 November 2026 the mobile number became required (it was optional from 4 November). That moved the policy date and `TERMS_VERSION`
to 7 November, so every person who had already finished the step is asked once more: their name and number are filled in, and they
tick the Terms again (a new `terms` row in `user_consent_events`). Someone who left the number empty before is asked for it then.

## Versions of the words

`services/users/consent-wording.js` holds the wording of the two tick boxes and their version names:

- `TERMS_VERSION` (for example `2026-11-07`) must equal the date on the policy pages (`BUSINESS.policy.updated` in
  `packages/seo/business.js`, for example "7 November 2026"). `tests/users/consent-wording.test.mjs` fails if they differ.
- `OFFERS_WORDING_VERSION` names the exact offers sentence.

When the Terms or the Privacy Policy change in a way that needs agreement again, change the date in `business.js` and `TERMS_VERSION`
together: everyone is then asked once more, and their new agreement is stored next to the old one in `user_consent_events`. If only the
offers sentence changes, add a new entry to `OFFERS_WORDINGS` and point `OFFERS_WORDING_VERSION` at it.

## Changing details later

Settings, Profile, "Your details" (`packages/ui/welcome/YourDetailsCard.jsx`): profile photo, name, mobile number (it can be changed, never cleared), and the offers switch. The offers
switch records each change with its time. The Notifications tab only points to it. The older "Product news" switch in Notifications is a
separate, inert setting and is not a consent. Never use it to decide who may be emailed.

## The profile photo

Settings, Profile, "Your details" starts with a profile photo (`packages/ui/welcome/ProfilePhotoField.jsx`). The picture is kept by Clerk, not in
our database. The picker hands the chosen file to Clerk (`user.setProfileImage({ file })`, and `{ file: null }` to remove it) and shows what Clerk
now holds. The round pictures in the sidebar, the top bar and the phone menu are Clerk's own `UserButton`, so they change by themselves. Nothing
about the photo is written to `users`.

- Rules (`packages/ui/welcome/profile-photo.js`): JPG, PNG, GIF or WebP, up to 10 MB (ten million bytes). They are Clerk's own limits, checked
  first so a wrong file is turned away in plain words before anything is sent. A HEIC photo (some phones save these) gets its own message. If
  Clerk still refuses a file, its two "wrong file" answers (`avatar_file_size_exceeded`, `avatar_file_type_invalid`) get our matching sentence;
  anything else gets the general one, never a raw message.
- Choosing a file uploads it at once. "Remove photo" appears only when there is a picture of their own (`user.hasImage`). If the picture cannot be
  loaded, two letters stand in for it.
- The Privacy Policy already says Clerk holds the person's profile picture (the "Sign-in details" paragraph and the Clerk row in the table of
  services; `tests/policy/policy-content.test.mjs` checks it), so the picker needs no change to the policy or to the Terms date.
- Before this the only photo control was Clerk's own "Update profile" button in the account box lower on the page. On windows narrower than about
  1500px that box pushed the whole panel past the edge, so that button (and the mobile number box and the offers switch) could not be seen.

### The Settings Profile layout

Clerk's `<UserProfile />` draws a box that is a fixed 880px wide and 704px tall whatever room it is given, and it sets those sizes in its own
runtime styles. So `app/(dashboard)/settings/page.jsx` uses `minmax(0, 1fr)` for the panel column (a plain `1fr` refuses to be narrower than its
widest content) and wraps the box in `.ncj-clerk-profile`, whose rules in `app/globals.css` give Clerk's root and card box `width: 100%` and
`height: auto` (with `!important`, to beat Clerk's own styles; its edit forms open inside the box and make it taller). The end-to-end stand-in for
Clerk (`scripts/e2e/stubs/clerk.js`) now draws a box of the same size with the same class names, so the "photo and layout" tests in
`tests/e2e/welcome-gate.spec.js` fail if the page ever stops making room for it.

## Admin

Admin, Users (`app/(dashboard)/admin/users/page.jsx`, data from `services/users/admin-user-data.js`):

- Summary numbers: signed in, gave their name, added a mobile, said yes to offers, welcome step pending.
- Three views (everyone, said yes to offers, welcome step pending) and a search by email, name, mobile number or sign-in id. Fifty to a page.
- **Download CSV** (`GET /api/admin/users/export`): exactly the current view or search, with a byte-order mark so a spreadsheet reads
  names correctly. It writes an `admin_audit_log` row (`action: users.export`, the filter and the number of rows) **before** it hands
  anything over, and refuses if that row cannot be written. At most 5 exports a minute and 20,000 rows. Mobile numbers are written with
  their `+`, which a spreadsheet may drop when it opens the file.
- **Add earlier sign-ups** (`POST /api/admin/users/backfill`, `{ confirm: true }`): reads every person from Clerk and adds a record for
  anyone who does not have one (`source: clerk_backfill`, `visit_count: 0`, no confirmed name, welcome step pending). It never changes an
  existing record, runs one at a time (a second start is refused), stops at 20,000 people, and is audited. It is a manual action: run it
  once after the release, with the owner's go-ahead.

## Sending offers emails (not built yet)

Nothing in this release emails anyone. When offers emails are built, they must send only to people whose `users.offers_consent.granted`
is `true`, and must include a way to switch it off (the Settings switch, or a link that does the same). The public Privacy Policy says
offers go only to people who said yes, and says the mobile number is not used for offers.

## Deleting a person

There is still no self-service delete. When someone asks to be deleted (see the Privacy Policy), remove their data from every collection
the app keeps it in. **This now includes `users` (match `clerk_id`) and `user_consent_events` (match `clerk_id`).** Keep a record only where
the law requires it, as the Privacy Policy says.

## Not built yet

- A Clerk webhook (`user.created`, `user.updated`, `user.deleted`) so a person is recorded the moment they sign up, even before they open
  the app. It needs a webhook endpoint set up in the Clerk dashboard. Until then the record is created on first open, and the backfill
  covers earlier people.
- Capturing where a person came from at sign-up (campaign or referral).

## Tests

- `tests/users/*.test.mjs`: the record, validation, wording versions, the routes, the admin list, export and backfill, the welcome logic, and the
  profile photo rules (`profile-photo.test.mjs`).
- `tests/e2e/welcome-gate.spec.js`, `tests/e2e/admin-users-page.spec.js`: the welcome step, the Settings card and the admin page in a real browser
  (they use the stubbed sign-in harness; the header of each file says how to run it).
- `tests/policy/policy-content.test.mjs`: the Privacy Policy and Terms sentences about these details are checked against the code.
