import { createHash, randomBytes, createHmac } from 'node:crypto'

export const hash = (value) => createHash('sha256').update(value).digest('hex')
export const secret = () => randomBytes(32).toString('hex')
export const digest = (data) => hash(JSON.stringify(data))
export const commitment = (snapshot, seed) => hash('PRP-1:' + digest(snapshot) + ':' + seed)

export const fixedList = (s) => (Array.isArray(s.fixed) ? s.fixed : s.fixed ? [s.fixed] : [])

// Each department is sampled without replacement. Reject the partial interval
// at the upper end of the 32-bit range so every index has equal probability.
export function draw(snapshot, seed, nonce) {
  const key = Buffer.from(seed, 'hex')
  const prefix = 'PRP-1:' + digest(snapshot) + ':' + nonce + ':'
  let counter = 0
  const results = []
  for (const person of fixedList(snapshot)) results.push({ ...person, method: '指定' })
  for (const { department, pool, count } of snapshot.groups) {
    const remaining = pool.slice()
    for (let i = 0; i < count; i++) {
      const n = remaining.length
      if (!n) throw Error('候选人数不足')
      let x
      do {
        x = createHmac('sha256', key)
          .update(prefix + counter++)
          .digest()
          .readUInt32BE()
      } while (x >= Math.floor(2 ** 32 / n) * n)
      const index = x % n
      const [person] = remaining.splice(index, 1)
      results.push({
        ...person,
        department,
        method: '随机',
        size: n,
        index: index + 1,
        word: x,
        counter: counter - 1,
      })
    }
  }
  return results
}

function verifySingle(record) {
  const { snapshot, seed, nonce, results, commit } = record
  if (
    !/^[0-9a-f]{64}$/.test(seed) ||
    !/^([0-9a-f]{64})$/.test(nonce) ||
    commitment(snapshot, seed) !== commit
  )
    return false
  if (record.reason || snapshot.version !== 'PRP-1' || !snapshot.groups.length) return false
  const ids = new Set(fixedList(snapshot).map((p) => p.id))
  if (ids.size !== fixedList(snapshot).length) return false
  let total = ids.size
  for (const g of snapshot.groups) {
    if (!Number.isInteger(g.count) || g.count < 1 || g.count > g.pool.length) return false
    total += g.count
    for (const p of g.pool) {
      if (ids.has(p.id)) return false
      ids.add(p.id)
    }
  }
  return total === snapshot.total && digest(draw(snapshot, seed, nonce)) === digest(results)
}

// Keep the first draw intact. Each supplement binds the previous proof and
// replaces only the selected slots, in department order.
export function replay(record) {
  if (!verifySingle(record)) return null
  const current = record.results.slice()
  let previous = record.commit
  const used = new Set(current.map((p) => p.id))
  const { code, name } = record.snapshot
  const pools = new Map(
    [...record.snapshot.groups, ...(record.snapshot.reserves || [])].map((g) => [g.dept, g]),
  )
  for (const [i, round] of (record.rounds || []).entries()) {
    const s = round.snapshot
    if (
      !verifySingle(round) ||
      s.code !== code ||
      s.name !== name ||
      s.previous !== previous ||
      s.round !== i + 1 ||
      !s.reason.trim() ||
      fixedList(s).length ||
      s.removed.length !== s.total ||
      new Set(s.removed.map((p) => p.id)).size !== s.total
    )
      return null
    const slots = new Map(current.map((p, i) => [p.id, i]))
    let next = 0
    for (const g of s.groups) {
      const original = pools.get(g.dept)
      if (original) {
        const eligible = new Map(original.pool.map((p) => [p.id, digest(p)]))
        if (g.department !== original.department || g.pool.some((p) => eligible.get(p.id) !== digest(p)))
          return null
      } else {
        if (!fixedList(record.snapshot).some((p) => p.dept === g.dept && p.department === g.department))
          return null
        pools.set(g.dept, g)
      }
      if (g.pool.some((p) => used.has(p.id))) return null
      const removed = s.removed.filter((p) => p.department === g.department)
      if (removed.length !== g.count) return null
      for (const old of removed) {
        const index = slots.get(old.id)
        if (index === undefined || digest(current[index]) !== digest(old)) return null
        current[index] = round.results[next++]
        used.add(current[index].id)
      }
    }
    previous = round.commit
  }
  return current
}

export function verify(record) {
  const current = replay(record)
  return !!current && (!('current' in record) || digest(current) === digest(record.current))
}
