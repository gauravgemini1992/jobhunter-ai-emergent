# Who can open Admin

The rule: **only the owner**. The owner's own address, `gaurav.gemini1992@gmail.com`, is **built into the code**. Signed in with
that address, the owner can always open `/admin` and the admin API. Nobody else can, however they sign up and whatever the Render
settings say or fail to say, unless the owner deliberately names them in the Render settings. Nobody can be added to the list
from the browser.

The **Admin** item in the Account menu follows the same rule: everybody sees **Settings**; **Admin** appears only for a sign-in
the gate lets in (the owner address, or someone the owner named in the Render settings).

## Where the decision is made (one place)

`services/admin/admin-access.js`, function `canOpenAdmin({ userId, user })`. Three things use it, so they can never disagree:

1. the admin API guard in `app/api/[[...path]]/route.js` (every `/api/admin/*` route sits behind one guard block);
2. the admin pages: `app/(dashboard)/admin/layout.jsx` redirects everyone else to `/dashboard`;
3. `/api/me/is-admin`, which decides whether the Admin link is shown at all. Its answer is never cached (`Cache-Control:
   no-store`, and the menu asks again whenever the signed-in person changes), so one person's "yes" cannot stay on screen for the
   next person.

The identity comes only from Clerk: the signed-in id (`auth()`) and the Clerk user object for that same id (`currentUser()`).
Nothing from the visitor's request (body, header, query, cookie value) is ever read by this module. A test pins that.

## The built-in owner address

`BUILT_IN_OWNER_EMAILS` in `services/admin/admin-users.service.js` (frozen, one address). It counts only when it is the person's
**primary** address on the Clerk account **and Clerk has verified it**, and the match is exact: a different domain, the
`googlemail.com` twin, the dot-less twin, a `+tag`, a prefix or a suffix never match. If Clerk cannot be reached (so no user object),
nothing is matched and nobody is let in by the error.

Because the owner is always present, there is no longer a "no admin list at all" state:

* saved records in `admin_users` grant nothing (only `ADMIN_ALLOW_DB_ROSTER=true` brings them back);
* `ADMIN_BOOTSTRAP_ENABLED=true` can no longer make a stranger a super admin;
* a site whose Render settings were never filled in, or were filled in wrongly, is closed to everybody except the owner.

The only way to switch it off is `ADMIN_BUILT_IN_OWNER=off` in the Render settings (the word `off`, any case; anything else keeps it
on). It is a break-glass for the day the owner's address changes; the access report then shows a finding, and if no Render list is
set either, a critical one.

## The settings (Render, Environment)

| Setting | What to put | Notes |
| --- | --- | --- |
| *(nothing)* | | The owner address is built in. With nothing set, only the owner can open Admin. |
| `ADMIN_USER_IDS` | **leave unset**, unless someone besides the owner should get in: their Clerk user id (`user_…`) | Does not depend on any e-mail address at all. Anything named here can open Admin **as well as the owner**; the access report counts and flags every such entry. |
| `ADMIN_EMAILS` | **leave unset**, unless someone besides the owner should get in: their address | Counts only if it is the **primary** address on the Clerk account **and Clerk has verified it**. Several addresses can be separated by commas. |
| `ADMIN_ALLOW_DB_ROSTER` | leave **unset** | Only the exact value `true` switches it on. It lets saved records in the database open Admin as well. Off is the safe setting. |
| `ADMIN_BOOTSTRAP_ENABLED` | leave **unset** | An old first-set-up switch. It can no longer make anyone an admin; it is only reported if left on. |
| `ADMIN_BUILT_IN_OWNER` | leave **unset** | Only the word `off` switches the built-in owner address off (break-glass, see above). |

Changing a setting needs a redeploy on Render (about six and a half minutes; the site gives a short 502 during the switch).

## The modes (what the access report calls them)

* **`owner_only` (the intended setup):** the reader is signed in with the built-in owner address, the Render list names nobody
  else, and the saved list is off. Only the owner can open Admin.
* **`settings_only`:** the saved list is off, but the Render list also names somebody else (the report counts them and raises a
  *high* finding, "Admin should be only yours"), or the reader is not the built-in owner address (for example a person named on
  the Render list by id).
* **`settings_and_list`:** `ADMIN_ALLOW_DB_ROSTER=true` is on, so saved records can open Admin too (a *medium* finding).
* **`list_only_no_settings`:** reachable only with `ADMIN_BUILT_IN_OWNER=off` and no Render list. Saved records decide, as they did
  before November 2026. The report calls it **critical**.

Adding or promoting someone through the API answers `roster_locked` in every mode except `settings_and_list` and
`list_only_no_settings`. Removing an old record is always allowed.

## What the gate refuses (and why)

The November 2026 audit found four ways somebody other than the owner could, in principle, have ended up with admin, and a fifth
was closed by the built-in owner:

1. **Any address on the account was accepted**, whatever its state. An address that was never confirmed could match the list.
   Now only the verified primary address counts, and there is no fall-back to the first address in the list.
2. **Any admin could add or promote admins**, so one slip made a second admin. Now only the owner can change the list; a refusal is
   written to the audit log (`admin.roster_denied`).
3. **Saved records outlived the Render list**, and the owner's own mirror record looked like a grant. Mirrors are display only
   (`source: 'env'`, never a grant) and old records are ignored.
4. **The bootstrap switch** ("the next signed-in person becomes super admin") could be left on. It now never grants anything.
5. **No Render list meant "saved records decide"**, so old records from earlier test accounts could open Admin on a site whose
   settings were missing or mistyped. Now the built-in owner address is always in force and the saved list is off by default.

## Checking it yourself

Admin → **Admin Access** (`/admin/access`) shows, in plain words, how access is decided, the built-in owner address (masked), how
many entries the Render list has (masked), every saved record with a clear "grants nothing / can open Admin", whether *you* got in
and through which door, and any findings. Every address and id on that page and in its report (`GET /api/admin/access-report`) is
partly hidden. The page is read-only: nothing can be added or removed there, on purpose.

## If you are locked out

You cannot be locked out by a missing or wrong Render setting: the built-in address is in the code. If you can no longer sign in
with that address (it changed, or the account has a different primary address), set `ADMIN_USER_IDS` (your Clerk user id) and/or
`ADMIN_EMAILS` in the Render settings and redeploy; that is the recovery that does not depend on the database. To retire the
built-in address itself, set `ADMIN_BUILT_IN_OWNER=off` (and fill in the Render list first, or nobody can open Admin).

## Tests

* `npm run test:security-admin-authorization`: the gate in every case: verified and unverified addresses, look-alike addresses,
  forged identities, the built-in owner with nothing and with something in the Render settings, the roster rules, the Account
  menu for the owner and for other sign-ins, the access report, the older security-audit report, and static checks that no admin
  route or page sits outside the guard, that no bypass switch exists, that the settings are read in one place, and that the answer
  to "may this person see Admin" is never cached.
* `npm run test:security-static`, `npm run test:admin-config-pages`, `npm run test:security-admin-config-ownership`: the admin
  surfaces behind the gate.
* `npm run test:e2e:admin-access`: the Admin Access page in a real browser against the real gate (scratch database).
