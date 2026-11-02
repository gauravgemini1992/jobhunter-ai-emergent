// Extra voice interview credits: grant (idempotent on the Razorpay payment id), spend (atomic, never negative), restore (once per
// spend), revoke on refund (only if unspent), and the operator's grant / remove / restore.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/voice-credits.test.mjs
import { suite, dbSetup, uid } from './_helpers.mjs'

const t = suite('voice-credits')
const db = await dbSetup()
const { voiceCredits } = await import('@/services/entitlements/voice-credits.service')
const ledger = db.collection('voice_credit_ledger')
const rows = (userId) => ledger.find({ userId }).sort({ createdAt: 1, _id: 1 }).toArray()

await t.test('a payment grants one credit; the same payment id arriving again grants nothing', async () => {
  const u = uid('grant')
  const a = await voiceCredits.grantForPayment(u, { paymentId: 'pay_A1', orderId: 'order_A1', amountPaise: 9900 })
  t.eq([a.ok, a.applied, a.replay, a.balance], [true, true, false, 1])
  const b = await voiceCredits.grantForPayment(u, { paymentId: 'pay_A1', orderId: 'order_A1', amountPaise: 9900 })
  t.eq([b.ok, b.applied, b.replay, b.balance], [true, false, true, 1])
  t.eq((await voiceCredits.getBalance(u)).balance, 1)
  t.eq((await rows(u)).length, 1, 'one ledger row')
})

await t.test('two different payments grant two credits', async () => {
  const u = uid('two')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_B1', amountPaise: 9900 })
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_B2', amountPaise: 9900 })
  t.eq((await voiceCredits.getBalance(u)).balance, 2)
})

await t.test('eight parallel deliveries of the same payment (verify + webhook + retries) grant exactly one credit', async () => {
  const u = uid('race')
  const rs = await Promise.all(Array.from({ length: 8 }, () => voiceCredits.grantForPayment(u, { paymentId: 'pay_RACE', amountPaise: 9900 })))
  t.eq(rs.filter((r) => r.applied).length, 1)
  t.ok(rs.every((r) => r.ok))
  t.eq((await voiceCredits.getBalance(u)).balance, 1)
  t.eq((await rows(u)).length, 1)
})

await t.test('one payment id can credit only one user, whoever presents it', async () => {
  const owner = uid('owner'), thief = uid('thief')
  await voiceCredits.grantForPayment(owner, { paymentId: 'pay_ONCE', amountPaise: 9900 })
  const r = await voiceCredits.grantForPayment(thief, { paymentId: 'pay_ONCE', amountPaise: 9900 })
  t.eq([r.ok, r.reason], [false, 'KEY_CONFLICT'])
  t.eq((await voiceCredits.getBalance(thief)).balance, 0)
})

await t.test('spending takes one credit; with none left it fails and the balance never goes below zero', async () => {
  const u = uid('spend')
  t.eq((await voiceCredits.use(u, { key: 'use:x0' })).reason, 'NO_CREDIT', 'a user with no document')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_C1', amountPaise: 9900 })
  const s = await voiceCredits.use(u, { key: 'use:x1', sessionId: 'sess_1' })
  t.eq([s.ok, s.applied, s.balance], [true, true, 0])
  const again = await voiceCredits.use(u, { key: 'use:x2' })
  t.eq([again.ok, again.reason, again.balance], [false, 'NO_CREDIT', 0])
})

await t.test('spending is idempotent on its key', async () => {
  const u = uid('spend-idem')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_D1', amountPaise: 9900 })
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_D2', amountPaise: 9900 })
  await voiceCredits.use(u, { key: 'use:same' })
  const r = await voiceCredits.use(u, { key: 'use:same' })
  t.eq([r.ok, r.applied, r.replay, r.balance], [true, false, true, 1])
})

await t.test('ten parallel spends of three credits succeed exactly three times', async () => {
  const u = uid('par-spend')
  for (const p of ['pay_E1', 'pay_E2', 'pay_E3']) await voiceCredits.grantForPayment(u, { paymentId: p, amountPaise: 9900 })
  const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => voiceCredits.use(u, { key: `use:par${i}` })))
  t.eq(rs.filter((r) => r.ok).length, 3)
  t.eq((await voiceCredits.getBalance(u)).balance, 0)
})

await t.test('a spend that fails through our fault can be restored once, and only a real spend can be restored', async () => {
  const u = uid('restore')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_F1', amountPaise: 9900 })
  await voiceCredits.use(u, { key: 'use:f1', sessionId: 'sess_F1' })
  const nothing = await voiceCredits.restoreUse(u, { useKey: 'use:never-happened', reason: 'test' })
  t.eq([nothing.ok, nothing.reason], [false, 'NOT_SPENT'])
  const r1 = await voiceCredits.restoreUse(u, { useKey: 'use:f1', reason: 'avatar failed' })
  t.eq([r1.ok, r1.applied, r1.balance], [true, true, 1])
  const r2 = await voiceCredits.restoreUse(u, { useKey: 'use:f1', reason: 'avatar failed' })
  t.eq([r2.ok, r2.applied, r2.replay, r2.balance], [true, false, true, 1], 'a second restore of the same spend adds nothing')
  const other = await voiceCredits.restoreUse(uid('someone-else'), { useKey: 'use:f1', reason: 'not mine' })
  t.eq(other.reason, 'NOT_SPENT', 'another user cannot restore a spend that is not theirs')
})

await t.test('a refund of an unspent credit takes it back; the same refund again does nothing', async () => {
  const u = uid('refund')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_G1', amountPaise: 9900 })
  const r = await voiceCredits.revokeForRefund(u, { paymentId: 'pay_G1', refundId: 'rfnd_1', refundedPaise: 9900 })
  t.eq([r.ok, r.applied, r.revoked, r.flagged, r.balance], [true, true, true, false, 0])
  const again = await voiceCredits.revokeForRefund(u, { paymentId: 'pay_G1', refundId: 'rfnd_1', refundedPaise: 9900 })
  t.eq([again.ok, again.applied, again.balance], [true, false, 0])
})

await t.test('a refund after the credit was spent is flagged for review and the balance never goes negative', async () => {
  const u = uid('refund-spent')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_H1', amountPaise: 9900 })
  await voiceCredits.use(u, { key: 'use:h1', sessionId: 'sess_H1' })
  const r = await voiceCredits.revokeForRefund(u, { paymentId: 'pay_H1', refundId: 'rfnd_h', refundedPaise: 9900 })
  t.eq([r.ok, r.revoked, r.flagged, r.balance], [true, false, true, 0])
  const bal = await voiceCredits.getBalance(u)
  t.eq([bal.balance, bal.flags.length, bal.flags[0].type, bal.flags[0].payment_id, bal.flags[0].resolved], [0, 1, 'refund_after_spend', 'pay_H1', false])
  await voiceCredits.revokeForRefund(u, { paymentId: 'pay_H1', refundId: 'rfnd_h', refundedPaise: 9900 })
  t.eq((await voiceCredits.getBalance(u)).flags.length, 1, 'flagged once')
})

await t.test('a partial refund, or a refund of a payment that never granted a credit, changes nothing', async () => {
  const u = uid('refund-partial')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_I1', amountPaise: 9900 })
  const p = await voiceCredits.revokeForRefund(u, { paymentId: 'pay_I1', refundId: 'rfnd_p', refundedPaise: 5000 })
  t.eq([p.ok, p.applied, p.reason, p.balance], [true, false, 'PARTIAL_REFUND', 1])
  const n = await voiceCredits.revokeForRefund(u, { paymentId: 'pay_UNKNOWN', refundId: 'rfnd_n', refundedPaise: 9900 })
  t.eq([n.ok, n.applied, n.reason, n.balance], [true, false, 'NO_GRANT', 1])
})

await t.test('a refund that then fails gives the revoked credit back, once', async () => {
  const u = uid('refund-failed')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_J1', amountPaise: 9900 })
  await voiceCredits.revokeForRefund(u, { paymentId: 'pay_J1', refundId: 'rfnd_j', refundedPaise: 9900 })
  const a = await voiceCredits.unrevokeForRefund(u, { paymentId: 'pay_J1', refundId: 'rfnd_j' })
  t.eq([a.ok, a.applied, a.balance], [true, true, 1])
  const b = await voiceCredits.unrevokeForRefund(u, { paymentId: 'pay_J1', refundId: 'rfnd_j' })
  t.eq([b.applied, b.balance], [false, 1])
  const f = uid('refund-failed-flag')
  await voiceCredits.grantForPayment(f, { paymentId: 'pay_J2', amountPaise: 9900 })
  await voiceCredits.use(f, { key: 'use:j2' })
  await voiceCredits.revokeForRefund(f, { paymentId: 'pay_J2', refundId: 'rfnd_j2', refundedPaise: 9900 })
  await voiceCredits.unrevokeForRefund(f, { paymentId: 'pay_J2', refundId: 'rfnd_j2' })
  const bal = await voiceCredits.getBalance(f)
  t.eq([bal.balance, bal.flags[0].resolved], [0, true], 'a flagged refund that failed is closed, nothing is added')
})

await t.test('operator grant, remove and restore need a reason, record who did it, and stay inside the balance', async () => {
  const u = uid('admin')
  const noReason = await voiceCredits.adminGrant(u, { credits: 1, reason: '  ', actor: 'admin_1' }).catch((e) => ({ ok: false, reason: e.code }))
  t.eq([noReason.ok, noReason.reason], [false, 'REASON_REQUIRED'])
  const g = await voiceCredits.adminGrant(u, { credits: 2, reason: 'goodwill after the 3 Nov outage', actor: 'admin_1' })
  t.eq([g.ok, g.applied, g.balance], [true, true, 2])
  const tooMany = await voiceCredits.adminRemove(u, { credits: 3, reason: 'typo', actor: 'admin_1' })
  t.eq([tooMany.ok, tooMany.reason, tooMany.balance], [false, 'NO_CREDIT', 2])
  const rm = await voiceCredits.adminRemove(u, { credits: 1, reason: 'granted twice by mistake', actor: 'admin_1' })
  t.eq([rm.ok, rm.balance], [true, 1])
  const last = (await rows(u)).map((r) => [r.type, r.delta, r.actor, !!r.reason])
  t.eq(last, [['admin_grant', 2, 'admin_1', true], ['admin_remove', -1, 'admin_1', true]])
  await t.rejects(() => voiceCredits.adminGrant(u, { credits: 1000, reason: 'oops', actor: 'a' }), 'a fat-fingered amount is refused')
  await t.rejects(() => voiceCredits.adminGrant(u, { credits: 1.5, reason: 'oops', actor: 'a' }), 'whole credits only')
})

await t.test('an operator retry with the same idempotency key does not double-grant', async () => {
  const u = uid('admin-idem')
  await voiceCredits.adminGrant(u, { credits: 1, reason: 'support case 12', actor: 'a', idempotencyKey: 'case-12' })
  const r = await voiceCredits.adminGrant(u, { credits: 1, reason: 'support case 12', actor: 'a', idempotencyKey: 'case-12' })
  t.eq([r.applied, r.replay, r.balance], [false, true, 1])
})

await t.test('the ledger is append-only and always adds up to the balance', async () => {
  const u = uid('ledger')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_K1', amountPaise: 9900 })
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_K2', amountPaise: 9900 })
  await voiceCredits.use(u, { key: 'use:k1' })
  await voiceCredits.restoreUse(u, { useKey: 'use:k1', reason: 'fault' })
  await voiceCredits.use(u, { key: 'use:k2' })
  await voiceCredits.revokeForRefund(u, { paymentId: 'pay_K1', refundId: 'r', refundedPaise: 9900 })
  const rc = await voiceCredits.reconcile(u)
  t.eq([rc.ok, rc.balance, rc.ledger_sum, rc.missing_rows], [true, 0, 0, 0])
  const list = await voiceCredits.listLedger(u, { limit: 50 })
  t.eq(list.map((r) => r.type), ['grant', 'grant', 'use', 'restore', 'use', 'revoke'])
  t.ok(list.every((r) => r.key && r.id && r.createdAt && Number.isInteger(r.balance_after)))
})

await t.test('if the process died between the balance change and the ledger row, a retry writes the missing row', async () => {
  const u = uid('crash')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_L1', amountPaise: 9900 })
  await ledger.deleteOne({ key: 'payment:pay_L1' })
  t.eq((await voiceCredits.reconcile(u)).missing_rows, 1, 'the gap is visible')
  const r = await voiceCredits.grantForPayment(u, { paymentId: 'pay_L1', amountPaise: 9900 })
  t.eq([r.ok, r.applied, r.replay, r.balance], [true, false, true, 1], 'no second credit')
  t.eq(await ledger.countDocuments({ key: 'payment:pay_L1' }), 1, 'the row is back')
  t.eq((await voiceCredits.reconcile(u)).ok, true)
})

await t.test('a payment id is remembered forever, not just for the last 200 operations', async () => {
  const u = uid('window')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_OLD', amountPaise: 9900 })
  for (let i = 0; i < 210; i++) await voiceCredits.adminGrant(u, { credits: 1, reason: 'bulk', actor: 'a', idempotencyKey: `bulk-${u}-${i}` })
  const doc = await db.collection('voice_credits').findOne({ _id: u })
  t.ok(doc.applied.length <= 200, 'the embedded recent-keys list is capped')
  const r = await voiceCredits.grantForPayment(u, { paymentId: 'pay_OLD', amountPaise: 9900 })
  t.eq([r.applied, r.replay], [false, true])
  t.eq((await voiceCredits.getBalance(u)).balance, 211)
})

await t.test('refund events carry only a payment id: findGrantByPayment says who was credited', async () => {
  const u = uid('find-grant')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_FG1', orderId: 'order_FG1', amountPaise: 9900 })
  const g = await voiceCredits.findGrantByPayment('pay_FG1')
  t.eq([g.userId, g.type, g.key], [u, 'grant', 'payment:pay_FG1'])
  t.eq(await voiceCredits.findGrantByPayment('pay_NEVER'), null, 'unknown payment')
  t.eq(await voiceCredits.findGrantByPayment(''), null, 'empty payment id')
})

await t.test('a partial refund leaves the credit alone, leaves one flag for a person, and a repeat adds nothing', async () => {
  const u = uid('partial-flag')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_M1', amountPaise: 9900 })
  await voiceCredits.revokeForRefund(u, { paymentId: 'pay_M1', refundId: 'rfnd_m', refundedPaise: 4000 })
  await voiceCredits.revokeForRefund(u, { paymentId: 'pay_M1', refundId: 'rfnd_m', refundedPaise: 4000 })
  const bal = await voiceCredits.getBalance(u)
  t.eq([bal.balance, bal.flags.length, bal.flags[0].type, bal.flags[0].refund_id, bal.flags[0].resolved], [1, 1, 'partial_refund', 'rfnd_m', false])
  const types = (await rows(u)).map((r) => [r.type, r.delta])
  t.eq(types, [['grant', 1], ['refund_note', 0]], 'the ledger keeps a zero-value note, never a second revoke')
  t.eq((await voiceCredits.reconcile(u)).ok, true, 'ledger still adds up to the balance')
})

await t.test('a refund that failed and is later tried again (new refund id) can revoke again', async () => {
  const u = uid('refund-retry')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_N1', amountPaise: 9900 })
  await voiceCredits.revokeForRefund(u, { paymentId: 'pay_N1', refundId: 'rfnd_n1', refundedPaise: 9900 })
  await voiceCredits.unrevokeForRefund(u, { paymentId: 'pay_N1', refundId: 'rfnd_n1' })
  t.eq((await voiceCredits.getBalance(u)).balance, 1, 'credit given back after the failed refund')
  const second = await voiceCredits.revokeForRefund(u, { paymentId: 'pay_N1', refundId: 'rfnd_n2', refundedPaise: 9900 })
  t.eq([second.ok, second.applied, second.balance], [true, true, 0], 'the second refund takes it back again')
  t.eq((await voiceCredits.reconcile(u)).ok, true)
})

await t.test('bad input is refused before it touches the database', async () => {
  await t.rejects(() => voiceCredits.grantForPayment('', { paymentId: 'pay_X' }), 'no user')
  await t.rejects(() => voiceCredits.grantForPayment(uid('x'), { paymentId: '' }), 'no payment id')
  await t.rejects(() => voiceCredits.use(uid('x'), { key: '' }), 'no key')
  t.eq((await voiceCredits.getBalance('nobody_here')).balance, 0)
})

await t.done()
