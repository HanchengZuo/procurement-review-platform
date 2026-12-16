import { DatabaseSync, backup } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { join, resolve, dirname } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  readdirSync,
  appendFileSync,
} from 'node:fs'
import { copyFile, rename, access } from 'node:fs/promises'
import { createReadStream, createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { createGzip, createGunzip } from 'node:zlib'
import { createHash } from 'node:crypto'
import { verifyDocuments } from './documents.js'
import { commitment, digest, verify } from '../draw.js'

export const defaults = { port: 8088, daily: true, draw: true, https: false, dailyHour: 2, keepDays: 30 }
export const live = (root) => join(root, 'data', 'live')
export const fileOf = (dir) => join(dir, 'platform.sqlite')
const read = (p) =>
  readFileSync(p, 'utf8')
    .replace(/^\uFEFF/, '')
    .trim()
export const readJson = (path) => JSON.parse(read(path))
export function settings(dir) {
  const p = join(dir, 'settings.json')
  return validate(existsSync(p) ? readJson(p) : defaults)
}
function validate(c) {
  const { port, https, dailyHour, keepDays } = c
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    typeof https !== 'boolean' ||
    !Number.isInteger(dailyHour) ||
    dailyHour < 0 ||
    dailyHour > 23 ||
    !Number.isInteger(keepDays) ||
    keepDays < 1 ||
    keepDays > 3650
  )
    throw Error('settings.json 中的端口、HTTPS 开关、备份时间或保留天数无效')
  return { port, https, dailyHour, keepDays, daily: c.daily !== false, draw: c.draw !== false }
}
export function atomic(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = path + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, data, { flag: 'wx', flush: true })
  renameSync(tmp, path)
}
export function log(root, text) {
  const line = new Date().toISOString() + ' ' + text
  mkdirSync(join(root, 'logs'), { recursive: true })
  appendFileSync(join(root, 'logs', 'maintenance.log'), line + '\n')
  console.log(text)
}
export function inspect(db) {
  db.exec('PRAGMA trusted_schema=OFF')
  if (
    db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
    db.prepare('PRAGMA foreign_key_check').get()
  )
    throw Error('数据库完整性检查失败')
  if (!db.prepare("SELECT 1 FROM users WHERE username='root' AND active=1 AND role='admin'").get())
    throw Error('缺少 root 管理员')
  if (
    db
      .prepare(
        "SELECT count(*) n FROM sqlite_master WHERE type='trigger' AND name IN ('no_delete_log','no_edit_log','no_delete_draw','frozen')",
      )
      .get().n !== 4
  )
    throw Error('缺少历史记录保护规则')
  const documents = new Map()
  const rounds = new Map()
  let count = 0,
    head = '0'.repeat(64)
  for (const row of db.prepare('SELECT * FROM logs ORDER BY id').iterate()) {
    const { id, time, actor, ip, action, detail, prev, hash } = row
    if (++count !== id || prev !== head || digest([time, actor, ip, action, detail, prev]) !== hash)
      throw Error('日志链校验失败，序号 ' + id)
    if (['重新抽取', '生成确认单并封存', '上传签字件'].includes(action)) {
      const info = JSON.parse(detail)
      const kind = { 重新抽取: 'evidence', 生成确认单并封存: 'sheet', 上传签字件: 'signed' }[action]
      for (const file of info.files || []) {
        if (documents.has(file.id)) throw Error('重复附件编号')
        documents.set(file.id, { ...file, actor, pid: info.id, kind })
      }
    }
    if (action === '重新抽取') {
      const event = JSON.parse(detail)
      if (!rounds.has(event.id)) rounds.set(event.id, [])
      rounds.get(event.id).push(event)
    }
    head = hash
  }
  verifyDocuments(db, documents)
  let records = 0
  for (const r of db.prepare('SELECT * FROM records ORDER BY id').iterate()) {
    const snapshot = JSON.parse(r.snapshot)
    if (
      r.code !== snapshot.code ||
      r.created !== snapshot.created ||
      commitment(snapshot, r.seed) !== r.stamp ||
      (r.finished && !r.reason
        ? !verify({
            snapshot,
            seed: r.seed,
            commit: r.stamp,
            nonce: r.nonce,
            results: JSON.parse(r.results),
            rounds: rounds.get(r.id),
          })
        : !!(r.results || r.nonce || (!r.finished && r.reason)))
    )
      throw Error('抽取复算异常，项目 ' + r.code)
    if (r.results) rounds.delete(r.id)
    records++
  }
  if (rounds.size) throw Error('补抽记录缺少原始项目')
  const size = (t) => db.prepare('SELECT count(*) n FROM ' + t).get().n
  return {
    users: size('users'),
    departments: size('departments'),
    people: size('people'),
    records,
    count,
    head,
  }
}
export function describe(m) {
  return (
    '账号 ' +
    m.users +
    '，归口部门 ' +
    m.departments +
    '，专家 ' +
    m.people +
    '，抽取 ' +
    m.records +
    '，日志 ' +
    m.count +
    '，日志链末条摘要 ' +
    m.head
  )
}
async function fileHash(file, header) {
  const h = createHash('sha256')
  h.update(JSON.stringify(header))
  for await (const chunk of createReadStream(file)) h.update(chunk)
  return h.digest('hex')
}
const headerSize = 4096
export async function snapshot(root, kind, destination = join(root, 'backups'), dir = live(root)) {
  const source = fileOf(dir)
  if (!existsSync(source)) throw Error('未找到数据库，已停止备份')
  mkdirSync(destination, { recursive: true })
  const id = Date.now() + '-' + randomUUID().slice(0, 8)
  const file = join(destination, kind + '-' + id + '.prp')
  const temp = join(destination, '.' + id)
  mkdirSync(temp)
  try {
    const db = new DatabaseSync(source)
    const raw = fileOf(temp)
    try {
      db.exec('PRAGMA busy_timeout=10000')

      await backup(db, raw)
    } finally {
      db.close()
    }
    const copy = new DatabaseSync(raw)
    let summary
    try {
      copy.exec('PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; DELETE FROM sessions')
      summary = inspect(copy)
    } finally {
      copy.close()
    }
    const meta = { format: 1, id, kind, time: Date.now(), settings: settings(dir), summary }
    const sha256 = await fileHash(raw, meta)
    const header = Buffer.alloc(headerSize, 32)
    header.write(JSON.stringify({ meta, sha256 }))
    const output = join(temp, 'backup.partial')
    writeFileSync(output, header)
    await pipeline(
      createReadStream(raw),
      createGzip({ level: 4 }),
      createWriteStream(output, { flags: 'a' }),
    )
    renameSync(output, file)
    log(root, '已备份 ' + file + ' ' + describe(summary))
    return file
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
export async function unpack(file, dir) {
  mkdirSync(dir, { recursive: false })
  const raw = fileOf(dir)
  let header = ''
  for await (const chunk of createReadStream(file, { start: 0, end: headerSize - 1 }))
    header += chunk.toString()
  const { meta, sha256 } = JSON.parse(header)
  if (meta.format !== 1) throw Error('不支持的备份格式')
  await pipeline(
    createReadStream(file, { start: headerSize }),
    createGunzip(),
    createWriteStream(raw, { flags: 'wx' }),
  )
  if ((await fileHash(raw, meta)) !== sha256) throw Error('备份摘要不匹配')
  const db = new DatabaseSync(raw)
  try {
    const summary = inspect(db)
    if (digest(summary) !== digest(meta.summary)) throw Error('数据量或日志链与备份不一致')
    db.exec('DELETE FROM sessions')
    if (db.prepare("SELECT mustChange FROM users WHERE username='root'").get().mustChange) {
      const { randomBytes, scryptSync } = await import('node:crypto')
      const password = randomBytes(18).toString('base64url'),
        salt = randomBytes(32).toString('hex')
      const encoded =
        salt +
        ':' +
        scryptSync(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }).toString(
          'hex',
        )
      db.prepare("UPDATE users SET password=?,locked=0,failures=0 WHERE username='root'").run(encoded)
      atomic(join(dir, 'root-initial.txt'), password + '\n')
    }

    inspect(db)
    atomic(join(dir, 'settings.json'), JSON.stringify(validate(meta.settings), null, 2))
    return meta
  } finally {
    db.close()
  }
}
export function prune(root, days, now = Date.now()) {
  const folder = join(root, 'backups')
  for (const name of readdirSync(folder)) {
    const m = /^(daily|draw)-(\d+)-[0-9a-f]{8}\.prp$/.exec(name)
    if (m && Number(m[2]) < now - days * 86400000) rmSync(join(folder, name))
  }
}
export async function mirror(root, file) {
  const cfg = join(root, 'config', 'mirror.txt')
  if (!existsSync(cfg) || !read(cfg)) return
  const destination = resolve(read(cfg))
  await access(destination)
  const target = join(destination, file.split(/[\\/]/).pop())
  if (resolve(file) === target) throw Error('镜像目录不能是本机备份目录')
  const temp = target + '.' + randomUUID() + '.part'
  await copyFile(file, temp)
  if ((await fileHash(temp, '')) !== (await fileHash(file, ''))) throw Error('异地备份校验失败')
  await rename(temp, target)
  log(root, '异地副本已校验 ' + target)
}
