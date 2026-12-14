import { createHash, randomBytes, createHmac } from 'node:crypto'

export const hash = (value) => createHash('sha256').update(value).digest('hex')
export const secret = () => randomBytes(32).toString('hex')
export const digest = (data) => hash(JSON.stringify(data))
export const commitment = (snapshot, seed) => hash('PRP-1:' + digest(snapshot) + ':' + seed)

// Each department is sampled without replacement. Reject the partial interval
// at the upper end of the 32-bit range so every index has equal probability.
export function draw(snapshot, seed, nonce) {
  const key = Buffer.from(seed, 'hex')
  const prefix = 'PRP-1:' + digest(snapshot) + ':' + nonce + ':'
  let counter = 0
  const results = []
  if (snapshot.fixed) results.push({ ...snapshot.fixed, method: '指定' })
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

export function verify(record) {
  const { snapshot, seed, nonce, results, commit } = record
  if (
    !/^[0-9a-f]{64}$/.test(seed) ||
    !/^([0-9a-f]{64})$/.test(nonce) ||
    commitment(snapshot, seed) !== commit
  )
    return false
  if (record.reason || snapshot.version !== 'PRP-1' || !snapshot.groups.length) return false
  const ids = new Set(snapshot.fixed ? [snapshot.fixed.id] : [])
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
