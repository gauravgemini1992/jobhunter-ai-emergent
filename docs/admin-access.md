# Who can open Admin

The rule: **only the owner**. Nobody who signs up, however they sign up, can ever reach `/admin` or the admin API, and nobody
can be added to the list from the browser while the Render settings name the owner.

## Where the decision is made (one place)

`services/admin/admin-access.js`, function `canOpenAdmin({ userId, user })`. Three things use it, so they can never disagree:

1. the admin API guard in `app/api/[[...path]]/route.js` (every `/api/admin/*` route sits behind one guard block);
2. the admin pages: `app/(dashboard)/admin/layout.jsx` redirects everyone else to `/dashboard`;
3. `/api/me/is-admin`, which decides whether the Admin link is shown at all.

The identity comes only from Clerk: the signed-in id (`auth()`) and the Clerk user object for that same id (`currentUser()`).
Nothing from the visitor's request (body, header, query, cookie value) is ever read by this module. A test pins that.

## The settings (Render, Environment)

| Setting | What to put | Notes |
| --- | --- | --- |
| `ADMIN_EMAILS` | your own address, for example `gaurav.gemini1992@gmail.com` | Counts only if it is the **primary** address on the Clerk account **and Clerk has verified it**. Several addresses can be separated by commas. |
| `ADMIN_USER_IDS` | your Clerk user id (`user_…`, from the Clerk dashboard under Users) | Does not depend on any e-mail address at all. Worth setting as well, so a change to your address can never lock you out. |
| `ADMIN_ALLOW_DB_ROSTER` | leave **unset** | Only the exact value `true` switches it on. It lets saved records in the database open Admin as well. Off is the safe setting. |
| `ADMIN_BOOTSTRAP_ENABLED` | leave **unset** | A first-set-up switch. It does nothing once a Render list exists; it is only reported if left on. |

Changing a setting needs a redeploy on Render (about six and a half minutes; the site gives a short 502 during the switch).

## The two modes

* **Strict (the intended setup):** at least one of `ADMIN_EMAILS` / `ADMIN_USER_IDS` is set. Then only the Render list can open
  Admin. Saved records in `admin_users` are only records: they grant nothing, whatever role they carry. Adding or promoting
  someone through the API answers `roster_locked`. Removing an old record is always allowed.
* **Compatibility (only while no Render list exists):** the saved records work as they did before, but a real role is needed,
  `active` must not be `false`, and a display mirror never counts. The access report calls this out as a **critical** finding,
  because old records may still be in the database.

Setting `ADMIN_ALLOW_DB_ROSTER=true` while a Render list exists keeps both ways in. The report flags it as a medium finding.

## What the gate refuses (and why)

The November 2026 audit found four ways somebody other than the owner could, in principle, have ended up with admin:

1. **Any address on the account was accepted**, whatever its state. An address that was never confirmed could match the list.
   Now only the verified primary address counts, and there is no fall-back to the first address in the list.
2. **Any admin could add or promote admins**, so one slip made a second admin. Now only the owner (named in the Render settings)
   or, when the saved list is in use, a saved super admin can change the list; a refusal is written to the audit log
   (`admin.roster_denied`).
3. **Saved records outlived the Render list**, and the owner's own mirror record looked like a grant. Mirrors are display only
   (`source: 'env'`, never a grant) and old records are ignored in strict mode.
4. **The bootstrap switch** ("the next signed-in person becomes super admin") could be left on. It now works only when no Render
   list exists, the switch is on and the collection is empty, and the access report shows it as a high finding if it is on.

## Checking it yourself

Admin → **Admin Access** (`/admin/access`) shows, in plain words, how access is decided, how many entries the Render list has
(masked), every saved record with a clear "grants nothing / can open Admin", whether *you* got in and through which door, and any
findings. Every address and id on that page and in its report (`GET /api/admin/access-report`) is partly hidden. The page is
read-only: nothing can be added or removed there, on purpose.

## If you are locked out

Set `ADMIN_USER_IDS` (and/or `ADMIN_EMAILS`) in the Render settings to your own values and redeploy. That is the only recovery
that does not depend on the database. (If no Render list exists and the collection is empty, `ADMIN_BOOTSTRAP_ENABLED=true`
makes the next signed-in person the super admin; unset it straight afterwards.)

## Tests

* `npm run test:security-admin-authorization`: the gate in every case: verified and unverified addresses, forged identities, strict
  and compatibility modes, the roster rules, the access report, the older security-audit report, and static checks that no admin
  route or page sits outside the guard, that no bypass switch exists, and that the settings are read in one place.
* `npm run test:security-static`, `npm run test:admin-config-pages`, `tests/security/admin-config-ownership.mjs`: the admin
  surfaces behind the gate.
* `npm run test:e2e:admin-access`: the Admin Access page in a real browser against the real gate (scratch database).
