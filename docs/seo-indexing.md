# Search listing (Google, Bing): how the site is made readable and what is kept out

Release 22, November 2026. Written for the owner and for whoever works on the site next. No secrets in this file.

## 1. Why Google could not read the site

Sign-in (Clerk) still runs as a **development** instance (`living-wahoo-6.clerk.accounts.dev`). A development instance answers every request that
carries no cookie with a redirect (HTTP 307) to its own "handshake" address, and a crawler never keeps the cookie, so it is sent round in a loop.
Even `/robots.txt` and `/sitemap.xml` were redirected for a browser-like request. This is why the real fix is the move to a **production** Clerk
instance (task #100: DNS records at Spaceship, Clerk dashboard, Google sign-in credentials; it changes every user id, so it needs its own plan).

Until then, `middleware.js` lets **known search crawlers reading public pages** skip Clerk's middleware (rules in `lib/crawler-access.js`):

- only `GET` and `HEAD`;
- `/robots.txt`, `/sitemap.xml`, `/feed.xml` and `/gsc-verify` for everybody;
- other pages only when the User-Agent is a named crawler (Googlebot and its variants, Google-InspectionTool, Bingbot, DuckDuckBot, Applebot,
  LinkedInBot, Twitterbot, Facebook, WhatsApp and similar, plus anything that calls itself a bot, crawler or spider);
- never for signed-in pages (`PROTECTED_PREFIXES`), the sign-in and sign-up pages, `/sso-callback`, `/mock-interview` or any `/api` route, whatever the
  User-Agent says. A page that needs a signed-in user is still protected for everyone.

A User-Agent can be faked, but all a faker gets is the public page a visitor could already read; nothing private is reachable this way.
`tests/seo/crawler-access.mjs` pins the rules (including odd spellings such as `/Dashboard`, `//dashboard`, `/%64ashboard`).

## 2. AI-written pages are kept out of search results for now

Five groups of pages are written by an AI model the first time somebody opens them: `salary`, `company`, `resume-examples`, `interview-questions`,
`career-roadmap` (about 1,490 addresses). Their salary and company figures are estimates, and a large share of the saved pages used to be placeholders,
so Google could treat them as thin or mass-produced pages. Decision of 4 November 2026: **hide them from Google for now, keep them open to visitors,
open them group by group after a check by hand.**

- Setting: `NCJ_SEO_INDEX_GROUPS` on the web service (see `docs/ENV_VARIABLES.md`). Default none.
- What "closed" means: a `noindex, follow` robots tag on the page and on the group's list page, an `X-Robots-Tag: noindex, follow` header on
  responses that skip Clerk, no entry in `sitemap.xml`, and no `OccupationJsonLd` (the invented salary figures) on salary pages.
- The groups stay **crawlable** in `robots.txt` on purpose: a crawler must be able to open a page to read its `noindex`.
- A placeholder page ("being written") is always `noindex`, even when its group is open.
- To open a group later: read a sample of its pages, set `NCJ_SEO_INDEX_GROUPS=salary` (for example), redeploy, then submit the sitemap again.
  Note: once a group is open, the sitemap lists **every** address of that group, but a page nobody has opened yet is written on its first visit and
  answers a `noindex` placeholder until then. Search Console will then report "Submitted URL marked noindex" for those addresses. Before opening a
  group, either let the pages be written first (a crawl of the group, a few at a time) or accept those reports for the first days.
- Code: `lib/seo-policy.js`. Tests: `tests/seo/seo-policy.mjs`.

## 3. Placeholder pages (the 97% problem)

`SeoService.getOrGenerate` used to wait 20 seconds for the AI, then **save** a placeholder ("This guide is being generated...") as a published page and
throw the finished AI answer away, so the placeholder was served for ever. Interview-question pages have the longest answers, so 97% of the sampled ones
(499 live pages) were placeholders. Now:

- a visitor still waits at most `timeoutMs` (20 s), but the AI call keeps running and the real page is saved when it finishes: the next visit gets it;
- a placeholder is shown to that visitor only and never saved (the object carries `reason`, `fallback: true`, `published: false`);
- a placeholder saved by an older release is tried again on the next visit, then at most every 10 minutes if it keeps failing;
- at most 3 pages are written at once (more answer "busy" for that visitor, without starting the cool-down), and two visitors of the same page share one AI call;
  a visitor whose first look at the database was a moment too early looks once more before starting a second call;
- an AI answer with no introduction of at least 100 characters, or with no question and answer, is refused before it is saved (reason `empty_content`):
  the visitor sees the placeholder, the page is tried again after 10 minutes, and a forced "regenerate" never replaces a good page with an empty one.
  Admin → SEO Pages → Regenerate says "Not regenerated (reason)" when no new page was written (the route answers 409, or 404 for an unknown page).

Cost note: a crawler walking the library can now trigger first-view writes of real pages, which cost AI calls; the cap of three at a time bounds the rate.
Tests: `tests/seo/seo-placeholder-pages.mjs`. The sitemap leaves out placeholder rows when it gathers `lastmod` dates.

## 4. Sitemap and robots.txt

- `sitemap.xml` is built on each request (the service caches the dates for ten minutes). It was built once at build time before, when the database cannot
  be reached, so no page had a real `<lastmod>`. Dates are the stored `updatedAt` of each generated page; pages without a record get no `<lastmod>`
  (a made-up date would be worse). `<changefreq>` and `<priority>` are left out because Google ignores them.
- Left out of the sitemap: `/search`, `/design-system`, `/sign-in`, `/sign-up`, `/mic-test` and every closed group.
- `robots.txt` (text in `lib/robots-txt.js`, tests in `tests/seo/robots-rules.mjs`): the signed-in folders are closed, and so are the sign-in pages and the
  search form. The old file closed `/resume-examples` and `/interview-questions` **by accident** (their names begin like `/resume` and `/interview`);
  both are open again by name, also with a query string (`/resume-examples?utm_source=x`). `/api/og` is open so that Facebook, LinkedIn and X can fetch share pictures.

## 5. Page metadata

- The layout adds " · Not Cooked Jobs" to each title; about 50 pages used to add it again. Titles are now kept to 60 characters or less with the brand.
- The default canonical is `./` (the page itself). It was `/`, which named the home page as the original of every page that did not set its own.
- Share picture: `public/og-default.png` (1200 x 630, under 100 KB). A page that sets its own `openGraph` or `twitter` object replaces the layout's whole
  object, so each such page names the picture itself. Eleven pages named pictures under `/og/` that were never made; they now use the default one.
- A page that sets its own `openGraph` also sets its own `twitter` card (same title and description): without it the page inherits the layout's
  `twitter` object and X shows the home page's title for it (18 pages did). The test fails if a page forgets.
- Every public page with a metadata export has a description of its own. Ten pages had a title only (`/about`, `/faq`, `/careers`, `/media-kit`,
  `/updates` and the five `/trust` pages), so search results and share cards showed the home page's text for them. They now use
  `withShareCards({ title, description })` (`packages/seo/share-cards.js`), which also builds the matching Open Graph and X cards. The test fails for a
  page with no description, or with one that repeats another page's or the home page's. Not changed: 13 blog and tool titles built from data are 70 to 96
  characters long, which Google shortens in results (harmless), and `/pricing` has a long description (about 270 characters) that Google cuts.
- `/og-default.png` keeps its address when it is replaced, so it is cached for one day (not "for ever" like the fingerprinted files); a replaced picture reaches
  browsers and Cloudflare within a day, and Facebook, LinkedIn and X after they fetch it again (their own debuggers can force that).
- Tests: `tests/seo/page-metadata.mjs`.

## 6. After release 22 is live: what to do, in order

1. Check with a crawler User-Agent (`curl -A "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" -I https://www.notcookedjobs.com/`):
   expect 200 for `/`, `/robots.txt`, `/sitemap.xml`, and a `noindex` header on a salary page.
2. Google Search Console: the site is already verified (meta tag and HTML file are in place). Submit `https://www.notcookedjobs.com/sitemap.xml`, run URL Inspection (live test) on the home page.
3. Bing Webmaster Tools: import the site from Search Console, submit the sitemap. IndexNow can follow.
4. Move Clerk to production (task #100). Once that is done the crawler bypass in `middleware.js` may be removed, or kept: it is harmless.
5. Nobody can promise a first-page position. Real results need weeks, real content people link to, and the production sign-in move.
