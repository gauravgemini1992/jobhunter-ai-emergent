#!/usr/bin/env node
// Moves a database onto the current plan catalog (prices, allowances) and feature registry. For production, where
// ENTITLEMENTS_AUTO_SEED=0 stops the app from doing it by itself.
//
//   node --import ./scripts/lib/register-at-alias.mjs scripts/billing/upgrade-plans.mjs            dry run: prints what would change
//   node --import ./scripts/lib/register-at-alias.mjs scripts/billing/upgrade-plans.mjs --apply    does it (idempotent)
//   ... --force                                                                                    re-applies the catalog even where
//                                                                                                  the stored version is current
//
// Reads MONGO_URL and DB_NAME from the environment and refuses to guess. Never run it against production without a fresh yes from
// the owner; it changes prices and allowances that real people are billed on. Changing a price later: edit
// services/entitlements/plan.catalog.js, bump PLAN_CATALOG_VERSION, run this.
const args = new Set(process.argv.slice(2))
const apply = args.has('--apply')
const force = args.has('--force')

if (!process.env.MONGO_URL) {
  console.error('MONGO_URL is not set. This script will not guess which database to change.')
  process.exit(2)
}

const { previewCatalogUpgrade, upgradeCatalog } = await import('@/services/entitlements/catalog-upgrade')
try {
  const out = apply ? await upgradeCatalog({ dryRun: false, force, actor: 'script' }) : { ...(await previewCatalogUpgrade({ force })), dry_run: true }
  const head = apply ? 'APPLIED' : 'DRY RUN (nothing was changed; add --apply to do it)'
  console.log(`${head} | catalog version ${out.catalog_version} | database ${process.env.DB_NAME || '(from MONGO_URL)'}`)
  const preview = apply ? out.before : out
  for (const p of preview.plans) {
    const price = p.price_paise && p.action !== 'current' ? ` | price ${p.price_paise.from ?? '-'} -> ${p.price_paise.to}` : ''
    console.log(`  ${p.code.padEnd(16)} ${p.action.padEnd(8)}${price}${p.razorpay_plan_id_dropped ? ' | Razorpay plan id dropped (new one on next checkout)' : ''}${p.changes?.length ? ` | changes: ${p.changes.join(', ')}` : ''}`)
  }
  if (preview.deprecated.length) console.log(`  switched off (never deleted): ${preview.deprecated.join(', ')}`)
  console.log(`  feature registry: ${preview.features.to_apply} of its rows to apply`)
  if (apply) console.log(`  result: plans ${JSON.stringify(out.plans)} | features ${JSON.stringify(out.features)}`)
  process.exit(0)
} catch (e) {
  console.error('Upgrade failed:', e?.message || e)
  process.exit(1)
}
