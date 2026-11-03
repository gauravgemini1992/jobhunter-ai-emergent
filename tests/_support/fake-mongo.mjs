// Shared in-memory stand-in for the slice of the MongoDB driver the Release 16 job code uses.
// It is NOT a test (nothing runs when it is imported); it exists so the new tests (and the two
// older fakes that had to learn new query operators) agree on what Mongo does:
//
//   * a filter is matched with MongoDB semantics for the operators the code uses: equality
//     (null also matches a MISSING field), $eq $ne $in $nin $lt $lte $gt $gte $exists $not $type
//     ($type: 'string' | 'number' | 'date' | 'bool' | 'object' | 'array' | 'null'; a missing field has
//     no type, and {$not: {$type: 'string'}} matches it, as in MongoDB), and the logical $or $and $nor. The range operators only match values of the SAME type, exactly like
//     MongoDB's type bracketing: a Date, a number or a missing field is never "less than" an ISO
//     string. {$ne: true} DOES match a document where the field is missing.
//   * updateOne/upsert: an upsert that finds no match inserts a document built from the equality
//     parts of the filter plus $setOnInsert plus $set; when the filter names an _id that already
//     exists (the document is there, it just did not match the other conditions) it throws a
//     duplicate-key error (code 11000), which is what makes the "claim" in pull-schedule.js atomic.
//   * every operation is async and yields once first, so two "concurrent" callers genuinely
//     interleave, while the check-and-update itself is one synchronous step (like a Mongo document
//     write).
//   * calls are recorded in `col.calls` so tests can assert on the exact filters sent.

const isPlainObject = v => v !== null && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)
const isOperatorObject = v => isPlainObject(v) && Object.keys(v).length > 0 && Object.keys(v).every(k => k.startsWith('$'))

const sameType = (a, b) => {
  if (a instanceof Date && b instanceof Date) return true
  return typeof a === typeof b && a !== null && b !== null && !(a instanceof Date) && !(b instanceof Date)
}
function compare(a, b) {
  const x = a instanceof Date ? a.getTime() : a
  const y = b instanceof Date ? b.getTime() : b
  return x < y ? -1 : x > y ? 1 : 0
}

function bsonType(value) {
  if (value === undefined) return 'missing'
  if (value === null) return 'null'
  if (value instanceof Date) return 'date'
  if (Array.isArray(value)) return 'array'
  return { string: 'string', number: 'number', boolean: 'bool', object: 'object' }[typeof value] || typeof value
}

function fieldMatches(value, cond) {
  if (isOperatorObject(cond)) {
    for (const [op, arg] of Object.entries(cond)) {
      switch (op) {
        case '$eq': if (!fieldMatches(value, arg)) return false; break
        case '$ne': if (fieldMatches(value, arg)) return false; break
        case '$in': if (!arg.some(a => fieldMatches(value, a))) return false; break
        case '$nin': if (arg.some(a => fieldMatches(value, a))) return false; break
        case '$exists': if ((value !== undefined) !== !!arg) return false; break
        case '$not': if (fieldMatches(value, arg)) return false; break
        case '$type': if (bsonType(value) !== arg) return false; break
        case '$lt': if (!(sameType(value, arg) && compare(value, arg) < 0)) return false; break
        case '$lte': if (!(sameType(value, arg) && compare(value, arg) <= 0)) return false; break
        case '$gt': if (!(sameType(value, arg) && compare(value, arg) > 0)) return false; break
        case '$gte': if (!(sameType(value, arg) && compare(value, arg) >= 0)) return false; break
        default: throw new Error(`fake-mongo: unsupported operator ${op}`)
      }
    }
    return true
  }
  if (cond === null) return value === null || value === undefined // MongoDB: null matches a missing field too
  if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime()
  if (typeof cond === 'object' && cond !== null && typeof cond.toString === 'function' && typeof value === 'object' && value !== null) return String(value) === String(cond) // ObjectId-like
  return value === cond
}

export function matchesQuery(doc, filter = {}) {
  for (const [key, cond] of Object.entries(filter || {})) {
    if (key === '$or') { if (!cond.some(f => matchesQuery(doc, f))) return false; continue }
    if (key === '$and') { if (!cond.every(f => matchesQuery(doc, f))) return false; continue }
    if (key === '$nor') { if (cond.some(f => matchesQuery(doc, f))) return false; continue }
    if (key.startsWith('$')) throw new Error(`fake-mongo: unsupported top-level operator ${key}`)
    if (!fieldMatches(doc[key], cond)) return false
  }
  return true
}

function equalityPart(filter, out = {}) {
  for (const [k, cond] of Object.entries(filter || {})) {
    if (k.startsWith('$')) continue
    if (isOperatorObject(cond)) { if ('$eq' in cond) out[k] = cond.$eq; continue }
    out[k] = cond
  }
  return out
}

function applyUpdate(doc, update, { inserting = false } = {}) {
  if (inserting) Object.assign(doc, update.$setOnInsert || {})
  Object.assign(doc, update.$set || {})
  for (const k of Object.keys(update.$unset || {})) delete doc[k]
  return doc
}

const yieldOnce = () => new Promise(resolve => setImmediate(resolve))

export class FakeCollection {
  constructor(docs = [], { name = 'fake' } = {}) {
    this.name = name
    this.docs = docs
    this.calls = []
    this.failNext = null // an Error to throw from the next call of the named op: { op, error }
  }
  _record(op, args) { this.calls.push({ op, ...args }) }
  _maybeFail(op) { if (this.failNext && this.failNext.op === op) { const e = this.failNext.error; this.failNext = null; throw e } }

  find(filter = {}, options = {}) {
    this._record('find', { filter, options })
    const self = this
    let limit = Infinity
    const rows = () => {
      self._maybeFail('find')
      const out = []
      for (const d of self.docs) { if (matchesQuery(d, filter)) { out.push(d); if (out.length >= limit) break } }
      if (!options.projection) return out.map(d => ({ ...d }))
      return out.map(d => {
        const o = {}
        for (const k of Object.keys(options.projection)) if (options.projection[k] && k in d) o[k] = d[k]
        if (options.projection._id !== 0 && '_id' in d) o._id = d._id
        return o
      })
    }
    const cursor = {
      limit(n) { limit = n; return cursor },
      async toArray() { await yieldOnce(); return rows() },
      async *[Symbol.asyncIterator]() { await yieldOnce(); for (const r of rows()) yield r },
      close() {},
    }
    return cursor
  }
  async findOne(filter = {}) {
    this._record('findOne', { filter })
    await yieldOnce(); this._maybeFail('findOne')
    const d = this.docs.find(x => matchesQuery(x, filter))
    return d ? { ...d } : null
  }
  async countDocuments(filter = {}, options = {}) {
    this._record('countDocuments', { filter, options })
    await yieldOnce()
    const n = this.docs.filter(d => matchesQuery(d, filter)).length
    return options.limit ? Math.min(n, options.limit) : n
  }
  async updateOne(filter, update, options = {}) {
    this._record('updateOne', { filter, update, options })
    await yieldOnce(); this._maybeFail('updateOne')
    const doc = this.docs.find(d => matchesQuery(d, filter))
    if (doc) { applyUpdate(doc, update); return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 } }
    if (!options.upsert) return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 }
    const fresh = applyUpdate(equalityPart(filter), update, { inserting: true })
    if (fresh._id !== undefined && this.docs.some(d => d._id === fresh._id)) {
      throw Object.assign(new Error(`E11000 duplicate key error collection: ${this.name} index: _id_ dup key: { _id: "${fresh._id}" }`), { code: 11000 })
    }
    this.docs.push(fresh)
    return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: fresh._id }
  }
  async updateMany(filter, update) {
    this._record('updateMany', { filter, update })
    await yieldOnce(); this._maybeFail('updateMany')
    const matched = this.docs.filter(d => matchesQuery(d, filter))
    for (const d of matched) applyUpdate(d, update)
    return { matchedCount: matched.length, modifiedCount: matched.length }
  }
  async bulkWrite(ops, options = {}) {
    this._record('bulkWrite', { ops, options })
    await yieldOnce(); this._maybeFail('bulkWrite')
    let n = 0
    for (const op of ops) {
      if (!op.updateOne) throw new Error('fake-mongo: bulkWrite supports updateOne only')
      const { filter, update, upsert } = op.updateOne
      const doc = this.docs.find(d => matchesQuery(d, filter))
      if (doc) { applyUpdate(doc, update); n++; continue }
      if (!upsert) continue
      this.docs.push(applyUpdate(equalityPart(filter), update, { inserting: true })); n++
    }
    return { ok: 1, nModified: n }
  }
  async deleteMany(filter) {
    this._record('deleteMany', { filter })
    await yieldOnce(); this._maybeFail('deleteMany')
    const before = this.docs.length
    this.docs = this.docs.filter(d => !matchesQuery(d, filter))
    return { deletedCount: before - this.docs.length }
  }
}

export class FakeDb {
  constructor(seed = {}) {
    this.collections = {}
    for (const [name, docs] of Object.entries(seed)) this.collections[name] = new FakeCollection(docs.map(d => ({ ...d })), { name })
  }
  collection(name) { return (this.collections[name] ||= new FakeCollection([], { name })) }
}
