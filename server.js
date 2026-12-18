import { uploads } from './scripts/documents.js'
import { makeSheet } from './scripts/sheet.js'
import http from 'node:http'
import { isIP } from 'node:net'
import https from 'node:https'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { automatic } from './scripts/automatic.js'
import { atomic } from './scripts/storage.js'
import { readFileSync } from 'node:fs'
import { hash, secret, digest, commitment, draw, fixedList } from './draw.js'
import {
  db,
  one,
  all,
  run,
  transaction,
  audit,
  checkChain,
  encode,
  match,
  removeInitial,
  lock,
  finish,
  report,
} from './database.js'

const DEMO = process.env.DEMO === '1'
const roles = ['admin', 'user']
const root = process.env.PRP_HOME
const cloud = process.env.PRP_CLOUD_DIR
if (cloud && (root || DEMO || process.env.DATA_DIR !== join(cloud, 'data', 'live')))
  throw Error('云端数据目录配置不一致')
const tls = !!root && process.env.PRP_TLS === '1'
const secure = tls || process.env.SECURE_COOKIE === '1'
let scheduler
const fields = 'id,username,name,role,active,locked,failures,mustChange,lastLogin'
const cookieName = DEMO ? 'prp_demo' : 'prp'
const cookie = (token, seconds = 28800) =>
  cookieName +
  '=' +
  token +
  '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
  seconds +
  (secure ? '; Secure' : '')
const fail = (message, status = 400) => {
  throw Object.assign(Error(message), { status })
}
function str(v, max = 64, min = 1) {
  if (
    typeof v !== 'string' ||
    v.trim().length < min ||
    v.trim().length > max ||
    /[\u0000-\u001f]/.test(v)
  )
    fail('请检查必填项和字段长度')
  return v.trim()
}
function check(ok) {
  if (!ok) fail('没有此操作权限', 403)
}
function validPassword(p) {
  if (typeof p !== 'string' || p.trim().length < 10 || p.length > 128) fail('密码需为 10 至 128 位')
  return p
}
// The latest event is also the record version. Deletion keeps the original
// commitment, project code and sealed documents inside the audit chain.
const recordActions =
  "('锁定抽取范围','执行随机抽取','重新抽取','生成确认单并封存','上传签字件','作废待抽取项目','删除抽取记录','恢复抽取记录')"
const lastEvent = (key) =>
  `SELECT max(e.id) FROM logs e WHERE e.action IN ${recordActions} AND json_extract(e.detail,'$.id')=${key}`
function recordEvent(id) {
  return one(`SELECT id,action FROM logs WHERE id=(${lastEvent('?')})`, id)
}
function changeVisibility(ctx, b, restore) {
  check(ctx.root && !ctx.acting)
  if (!Number.isSafeInteger(b.id)) fail('记录编号无效')
  const r = one('SELECT id,code FROM records WHERE id=?', b.id)
  if (!r) fail('记录不存在', 404)
  const event = recordEvent(r.id)
  if (
    !event ||
    b.version !== event.id ||
    b.code !== r.code ||
    restore !== (event.action === '删除抽取记录')
  )
    fail('记录已变化，请刷新后核对', 409)
  const detail = { id: r.id, code: r.code, previous: event.id }
  if (!restore) detail.reason = str(b.reason, 200)
  audit(ctx, restore ? '恢复抽取记录' : '删除抽取记录', detail)
  if (scheduler) setImmediate(() => scheduler.queue())
  return {}
}
function byId(table, id) {
  if (!Number.isSafeInteger(id)) fail('编号无效')
  if (table === 'records' && recordEvent(id)?.action === '删除抽取记录') fail('该记录已删除', 404)
  return one('SELECT * FROM ' + table + ' WHERE id=?', id) || fail('记录不存在', 404)
}
function authenticate(ctx) {
  const user = one(
    'SELECT u.*,s.acting FROM sessions s JOIN users u ON u.id=s.uid WHERE token=? AND expires>? AND active=1 AND locked<=?',
    ctx.token,
    Date.now(),
    Date.now(),
  )
  if (!user) fail('登录已失效，请重新登录', 401)
  ctx.root = user.username === 'root' && user.role === 'admin' && !user.mustChange
  ctx.actor = user.name + ' (' + user.username + ')'
  let effective = user
  if (user.acting) {
    check(ctx.root)
    const target = byId('users', user.acting)
    if (!target.active || target.locked > Date.now()) {
      run('UPDATE sessions SET acting=NULL WHERE token=?', ctx.token)
      user.acting = null
    } else {
      effective = target
      ctx.actor = target.name + ' (' + target.username + ') [root 代操作]'
    }
  }
  ctx.acting = user.acting
  if (ctx.expected !== undefined && ctx.expected !== (user.acting || 0))
    fail('当前身份已更改，请刷新页面后重试', 409)
  ctx.user = effective
  ctx.admin = effective.role === 'admin'
  ctx.canDraw = roles.includes(effective.role)
  return effective
}

const dummy = await encode(secret())
const attempts = new Map()
setInterval(() => {
  for (const [ip, limit] of attempts) if (limit.until <= Date.now()) attempts.delete(ip)
}, 60000).unref()
async function login(ctx, b) {
  const username = str(b.username, 32),
    now = Date.now()
  ctx.actor = username
  if (typeof b.password !== 'string' || b.password.length > 128) fail('密码格式错误')
  let limit = attempts.get(ctx.ip)
  if (!limit || limit.until <= now) attempts.set(ctx.ip, (limit = { until: now + 60000, n: 0 }))
  if (++limit.n > 60) {
    fail('请求过于频繁，请稍后再试', 429)
  }
  const before = one('SELECT * FROM users WHERE username=?', username)
  const valid = await match(b.password, before?.password || dummy)
  const result = transaction(() => {
    const u = one('SELECT * FROM users WHERE username=?', username)
    if (!u || !u.active || u.password !== before?.password) {
      return { error: '账号或密码错误，或账号已停用' }
    }
    if (u.locked > Date.now()) {
      return {
        error:
          '账号已冻结，请在 ' + Math.ceil((u.locked - Date.now()) / 60000) + ' 分钟后重试，或联系管理员',
      }
    }
    if (!valid) {
      const failures = (u.locked ? 0 : u.failures) + 1
      const locked = failures >= 5 ? Date.now() + 900000 : 0
      run('UPDATE users SET failures=?,locked=? WHERE id=?', failures, locked, u.id)
      if (locked) run('DELETE FROM sessions WHERE uid=?', u.id)
      return { error: locked ? '连续输错 5 次，账号已冻结 15 分钟' : '账号或密码错误，或账号已停用' }
    }
    const token = secret()
    run('UPDATE users SET failures=0,locked=0,lastLogin=? WHERE id=?', Date.now(), u.id)
    run('DELETE FROM sessions WHERE expires<=?', Date.now())
    run(
      'INSERT INTO sessions(token,uid,expires) VALUES(?,?,?)',
      hash(token),
      u.id,
      Date.now() + 28800000,
    )
    ctx.res.setHeader('Set-Cookie', cookie(token))
    return { mustChange: u.mustChange }
  })
  if (result.error) fail(result.error, 400)
  return result
}
function revision() {
  return digest([all('SELECT * FROM departments ORDER BY id'), all('SELECT * FROM people ORDER BY id')])
}
function state(ctx) {
  const { user: u } = ctx
  const data = { me: one('SELECT ' + fields + ' FROM users WHERE id=?', u.id), demo: DEMO }
  if (u.mustChange && !ctx.acting) return data
  if (ctx.root) {
    data.rootId = ctx.acting ? one("SELECT id FROM users WHERE username='root'").id : u.id
    data.acting = ctx.acting || 0
    data.targets = all(
      "SELECT id,username,name,role,active,locked FROM users WHERE username!='root' ORDER BY id",
    )
  }
  data.departments = all('SELECT * FROM departments ORDER BY id')
  data.people = all('SELECT * FROM people ORDER BY id')
  data.revision = digest([data.departments, data.people])
  const records = all(`SELECT records.id,uid,code,created,finished,reason,
    last.id version, last.action='删除抽取记录' deleted,
    CASE WHEN last.action='删除抽取记录' THEN json_extract(last.detail,'$.reason') END deletionReason,
    json_extract(snapshot,'$.name') name,json_extract(snapshot,'$.actor') actor,
    EXISTS(SELECT 1 FROM documents WHERE pid=records.id AND kind='sheet') sealed,
    EXISTS(SELECT 1 FROM documents WHERE pid=records.id AND kind='signed') signed,
    json_extract(snapshot,'$.total') total,(SELECT count(*) FROM logs WHERE action='重新抽取' AND json_extract(detail,'$.id')=records.id) rounds
    FROM records LEFT JOIN logs last ON last.id=(${lastEvent('records.id')}) ORDER BY records.id DESC`)
  data.records = records.filter((r) => !r.deleted)
  if (ctx.root && !ctx.acting) data.deletedRecords = records.filter((r) => r.deleted)
  if (ctx.admin && scheduler) data.backup = scheduler.status()
  if (ctx.admin) data.users = all('SELECT ' + fields + ' FROM users ORDER BY id')
  return data
}
function save(ctx, b, pw) {
  check(ctx.admin)
  const table = b.table
  if (!['users', 'people', 'departments'].includes(table)) fail('类型无效')
  const cols = table === 'users' ? fields : '*'
  const get = (id) => one('SELECT ' + cols + ' FROM ' + table + ' WHERE id=?', id)
  if (b.id !== undefined && !Number.isSafeInteger(b.id)) fail('编号无效')
  const before = b.id ? get(b.id) : null
  if (b.id && !before) fail('记录不存在')
  const v = { name: str(b.name, 40), active: b.active === false ? 0 : 1 }
  if (table === 'people') {
    v.unit = str(b.unit ?? before?.unit ?? '', 120, 0)
    v.grade = str(b.grade || '', 40, 0)
    v.post = str(b.post || '', 40, 0)
    v.dept = byId('departments', b.dept).id
    if (
      one(
        'SELECT id FROM people WHERE name=? AND dept=? AND post=? AND grade=? AND unit=? AND id!=?',
        v.name,
        v.dept,
        v.post,
        v.grade,
        v.unit,
        b.id || 0,
      )
    )
      fail('该归口部门已有相同部门、姓名、岗位和岗级的专家')
  }
  if (table === 'users') {
    if (before?.username === 'root' || b.id === ctx.user.id) fail('不能编辑 root 或当前登录账号')
    v.username = before?.username || str(b.username, 32)
    if (!/^[a-z\d._-]{2,32}$/i.test(v.username)) fail('账号需为 2 至 32 位字母、数字或 . _ -')
    if (!roles.includes(b.role)) fail('角色无效')
    v.role = b.role
    if (!before && !pw) fail('请输入初始密码')
    if (pw) Object.assign(v, { password: pw, mustChange: 1, locked: 0, failures: 0 })
    if (before) run('DELETE FROM sessions WHERE uid=?', before.id)
  }
  const keys = Object.keys(v)
  let id = b.id
  if (before)
    run(
      'UPDATE ' + table + ' SET ' + keys.map((k) => k + '=?').join(',') + ' WHERE id=?',
      ...Object.values(v),
      id,
    )
  else
    id = run(
      'INSERT INTO ' + table + '(' + keys.join(',') + ') VALUES(' + keys.map(() => '?').join(',') + ')',
      ...Object.values(v),
    ).lastInsertRowid
  return { id }
}
function lockDraw(ctx, b) {
  check(ctx.canDraw)
  if (b.revision !== revision()) fail('专家库已更新，请刷新页面后重新核对名单', 409)
  const name = str(b.name, 100),
    code = str(b.code, 60).normalize('NFKC').trim().toUpperCase()
  if (!code) fail('请填写项目编号')
  if (one('SELECT id FROM records WHERE code=?', code))
    fail('该项目编号已使用，删除后也不能重复使用', 409)
  const { planned } = b
  if (!Number.isSafeInteger(planned) || planned < 1) fail('项目预定人数须为正整数')
  const reviewAt = str(b.reviewAt, 16),
    location = str(b.location, 160)
  const instant = new Date(reviewAt + ':00Z')
  if (
    !/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(reviewAt) ||
    !Number.isFinite(instant.getTime()) ||
    instant.toISOString().slice(0, 16) !== reviewAt
  )
    fail('请填写有效的评审时间')
  const ids = Array.isArray(b.fixed) ? b.fixed : b.fixed ? [b.fixed] : []
  const excluded = new Set(ids)
  if (
    !Array.isArray(b.groups) ||
    ids.length >= 1000 ||
    excluded.size !== ids.length ||
    ids.some((id) => !Number.isSafeInteger(id))
  )
    fail('指定专家重复或人数无效')
  const fixed = ids.map(
    (id) =>
      one(
        `SELECT p.id,p.name,p.post,p.grade,p.unit,d.name department,p.dept FROM people p
    JOIN departments d ON p.dept=d.id WHERE p.active AND d.active AND p.id=?`,
        id,
      ) || fail('指定专家不可用'),
  )
  const candidates = (dept) =>
    all('SELECT id,name,post,grade,unit FROM people WHERE dept=? AND active ORDER BY id', dept).filter(
      (p) => !excluded.has(p.id),
    )
  let total = fixed.length
  const seen = new Set()
  const groups = b.groups.map(({ dept, count }) => {
    const d = byId('departments', dept)
    if (!d.active || seen.has(dept) || !Number.isInteger(count) || count < 1)
      fail('请检查归口部门及抽取名额，同一归口部门请合并填写')
    seen.add(dept)
    const pool = candidates(dept)
    if (pool.length < count) fail(d.name + '可抽人数不足')
    total += count
    return { dept, department: d.name, count, pool }
  })
  if ((b.total !== undefined && total !== b.total) || !groups.length || total > 1000)
    fail('总人数最多 1000 人，至少随机抽取 1 人')
  const reserves = []
  for (const { dept, department } of fixed)
    if (!seen.has(dept)) {
      seen.add(dept)
      reserves.push({ dept, department, pool: candidates(dept) })
    }
  const snapshot = {
    version: 'PRP-1',
    code,
    name,
    procurement: str(b.procurement, 60),
    supervisor: str(b.supervisor, 40),
    planned,
    reviewAt,
    location,
    total,
    actor: ctx.actor,
    created: Date.now(),
    fixed: fixed.length > 1 ? fixed : (fixed[0] ?? null),
    groups,
    reserves,
  }
  const id = lock(ctx, snapshot)
  return report(byId('records', id))
}
function archive(ctx, pid, kind, round, files, time = Date.now()) {
  return files.map(({ content, ...file }) => {
    const { lastInsertRowid: id } = run(
      'INSERT INTO documents(pid,kind,round,actor,time,name,mime,sha,content) VALUES(?,?,?,?,?,?,?,?,?)',
      pid,
      kind,
      round,
      ctx.actor,
      time,
      file.name,
      file.mime,
      file.sha,
      content,
    )
    return { id, round, time, ...file }
  })
}
function details(ctx, row) {
  const r = report(row)
  r.uid = row.uid
  if (r.current) {
    r.units =
      r.confirmation?.units ||
      r.current.map(
        (p) => p.unit ?? one('SELECT unit FROM people WHERE id=? AND name=?', p.id, p.name)?.unit ?? '',
      )
    // Attachment names may identify private conversations. Keep them in the managed file list only.
    for (const round of r.rounds) delete round.files
    if (!ctx.admin && ctx.user.id !== row.uid) r.documents = []
  }
  return r
}
function managed(ctx, id) {
  const row = byId('records', id)
  check(ctx.admin || ctx.user.id === row.uid)
  return row
}
function openRecord(ctx, b) {
  const row = managed(ctx, b.id)
  if (!row.results) fail('仅已完成的抽取可以操作', 409)
  if (one("SELECT id FROM documents WHERE pid=? AND kind='sheet'", row.id))
    fail('项目已封存，不能补抽或重复生成确认单', 409)
  const r = details(ctx, row)
  if (!r.verified) fail('复算失败，操作已停止', 409)
  return r
}
async function seal(ctx, b) {
  const r = openRecord(ctx, b)
  if (b.confirm !== true || b.round !== r.rounds.length || b.commit !== r.commit)
    fail('请重新核对最终名单并确认封存', 409)
  const last = r.rounds.at(-1)
  const form = {
    procurement: r.snapshot.procurement || str(b.procurement, 60),
    supervisor: r.snapshot.supervisor || str(b.supervisor, 40),
    organizer: last?.snapshot.actor || r.organizer,
    finished: last?.finished || r.finished,
    units: r.units,
    time: Date.now(),
  }
  const content = await makeSheet(r, form)
  return transaction(() => {
    authenticate(ctx)
    check(!ctx.user.mustChange || ctx.acting)
    const latest = openRecord(ctx, b)
    if (
      latest.rounds.length !== b.round ||
      latest.commit !== b.commit ||
      digest(latest.units) !== digest(r.units)
    )
      fail('名单已更新，请重新核对', 409)
    const files = archive(
      ctx,
      r.id,
      'sheet',
      b.round,
      [{ name: '评审专家随机抽取结果确认单.pdf', mime: 'application/pdf', sha: hash(content), content }],
      form.time,
    )
    audit(ctx, '生成确认单并封存', { id: r.id, form, files, final: digest(r.current) })
    if (scheduler) setImmediate(() => scheduler.queue())
    return details(ctx, byId('records', r.id))
  })
}
function signed(ctx, b) {
  const row = managed(ctx, b.id)
  const sheet = one("SELECT id,round FROM documents WHERE pid=? AND kind='sheet'", row.id)
  if (!sheet || sheet.id !== b.sheet) fail('请先生成确认单并核对封存版本', 409)
  const docs = uploads(b.files, fail)
  const existing = new Set(all('SELECT sha FROM documents WHERE pid=?', row.id).map((x) => x.sha))
  for (const f of docs) {
    if (existing.has(f.sha)) fail('签字件不能与空白确认单或已上传文件相同')
    existing.add(f.sha)
  }
  const files = archive(ctx, row.id, 'signed', sheet.round, docs)
  audit(ctx, '上传签字件', { id: row.id, sheet: sheet.id, files })
  if (scheduler) setImmediate(() => scheduler.queue())
  return details(ctx, row)
}
function download(ctx, b) {
  managed(ctx, b.id)
  if (!Number.isSafeInteger(b.file)) fail('无效文件')
  const f = one('SELECT * FROM documents WHERE pid=? AND id=?', b.id, b.file)
  if (!f || hash(f.content) !== f.sha) fail('未找到文件或校验失败', 404)
  ctx.res.setHeader('Content-Type', f.mime)
  ctx.res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(f.name))
  ctx.res.end(f.content)
}

const redrawKey = secret()
function supplement(ctx, b, execute) {
  const r = openRecord(ctx, b)
  if (b.round !== r.rounds.length + 1) fail('记录已变化，请重新打开', 409)
  const docs = uploads(b.files, fail)
  const reason = str(b.reason, 200)
  const ids = new Set(Array.isArray(b.removed) ? b.removed : [])
  const removed = r.current.filter((p) => ids.has(p.id))
  if (!ids.size || ids.size !== removed.length || ids.size !== b.removed.length)
    fail('请选择当前名单中无法参加的专家')
  const used = new Set([...r.results, ...r.rounds.flatMap((x) => x.results)].map((p) => p.id))
  const s = r.snapshot
  const pools = [...s.groups, ...(s.reserves || []), ...r.rounds.flatMap((x) => x.snapshot.groups)]
  const groups = []
  for (const department of new Set(removed.map((p) => p.department))) {
    const count = removed.filter((p) => p.department === department).length
    const original = pools.find((g) => g.department === department)
    const dept = original?.dept ?? fixedList(s).find((p) => p.department === department)?.dept
    const active = all(
      'SELECT p.id,p.name,p.post,p.grade,p.unit FROM people p JOIN departments d ON d.id=p.dept WHERE p.dept=? AND d.active AND p.active ORDER BY p.id',
      dept,
    )
    const eligible = new Set(active.map((p) => p.id))
    // Older records did not lock a pool for designated-only departments.
    const pool = (original?.pool ?? active).filter((p) => eligible.has(p.id) && !used.has(p.id))
    if (pool.length < count)
      fail(department + '仅剩 ' + pool.length + ' 人可抽，需要 ' + count + ' 人，原名单保持不变')
    groups.push({ dept, department, count, pool })
  }
  const created = execute ? b.created : Date.now()
  if (!Number.isSafeInteger(created) || created > Date.now() || Date.now() - created > 600000)
    fail('请重新核对补抽范围', 409)
  const snapshot = {
    version: 'PRP-1',
    code: s.code,
    name: s.name,
    total: removed.length,
    actor: ctx.actor,
    created,
    round: b.round,
    previous: r.rounds.at(-1)?.commit ?? r.commit,
    reason,
    removed,
    evidence: docs.map((f) => f.sha),
    groups,
  }
  // Rebuild the preview from trusted data inside the write transaction.
  const seed = hash(redrawKey + ':' + ctx.token + ':' + digest(snapshot))
  const commit = commitment(snapshot, seed)
  if (!execute) return { snapshot, commit }
  if (b.commit !== commit) fail('补抽范围发生变化，请重新核对', 409)
  const nonce = b.nonce
  if (typeof nonce !== 'string' || !/^[a-f0-9]{64}$/.test(nonce)) fail('随机值无效')
  const results = draw(snapshot, seed, nonce)
  const files = archive(ctx, r.id, 'evidence', b.round, docs)
  audit(ctx, '重新抽取', {
    id: r.id,
    snapshot,
    seed,
    nonce,
    results,
    commit,
    finished: Date.now(),
    files,
  })
  const updated = details(ctx, byId('records', r.id))
  if (!updated.verified) fail('补抽校验未通过，名单保持不变', 409)
  if (scheduler) setImmediate(() => scheduler.queue())
  return updated
}
async function api(ctx, path, b) {
  if (path === 'login') return login(ctx, b)
  if (path === 'state') {
    try {
      authenticate(ctx)
    } catch (e) {
      if (e.status === 401) return {}
      throw e
    }
    return state(ctx)
  }
  ctx.expected = b.view ?? 0
  const u = authenticate(ctx)
  if (path === 'switch') {
    check(ctx.root)
    return transaction(() => {
      const target = byId('users', b.id)
      if (!target.active || target.locked > Date.now()) fail('账号已停用或冻结，暂不可切换')
      run(
        'UPDATE sessions SET acting=? WHERE token=?',
        target.username === 'root' ? null : target.id,
        ctx.token,
      )
      return {}
    })
  }
  if (path === 'logout') {
    run('DELETE FROM sessions WHERE token=?', ctx.token)
    ctx.res.setHeader('Set-Cookie', cookie('', 0))
    return {}
  }
  if (path === 'password') {
    check(!ctx.acting)
    validPassword(b.password)
    if (typeof b.old !== 'string' || b.old.length > 128 || !(await match(b.old, u.password)))
      fail('原密码错误')
    if (b.password === b.old) fail('新密码不能与原密码相同')
    const pw = await encode(b.password)
    transaction(() => {
      if (authenticate(ctx).password !== u.password) fail('凭据已变更，请重新登录', 401)
      run('UPDATE users SET password=?,mustChange=0 WHERE id=?', pw, u.id)
      run('DELETE FROM sessions WHERE uid=? AND token!=?', u.id, ctx.token)
    })
    if (u.username === 'root') removeInitial()
    return {}
  }
  check(!u.mustChange || ctx.acting)
  if (path === 'delete-record' || path === 'restore-record')
    return transaction(() => changeVisibility(ctx, b, path === 'restore-record'))
  if (path === 'seal') return seal(ctx, b)
  if (path === 'signed') return transaction(() => signed(ctx, b))
  if (path === 'document') return download(ctx, b)
  if (path === 'save') {
    check(ctx.admin)
    const pw = b.table === 'users' && b.password ? await encode(validPassword(b.password)) : null
    authenticate(ctx)
    return transaction(() => save(ctx, b, pw))
  }
  if (path === 'batch') {
    check(ctx.admin)
    if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > 500) fail('请每次导入 1 至 500 人')
    return transaction(() => {
      const ids = b.rows.map((row, i) => {
        if (!Array.isArray(row)) fail('行格式错误')
        const values = row.length >= 5 && /^\d+$/.test(String(row[0]).trim()) ? row.slice(1) : row
        if (![4, 5].includes(values.length)) fail('第 ' + (i + 1) + ' 行列数有误')
        const [name, post, grade, department, unit = ''] = values
        const d = one('SELECT id FROM departments WHERE name=?', str(department, 40))
        if (!d) fail('第 ' + (i + 1) + ' 行归口部门不存在，请先新增对应归口部门')
        return save(ctx, { table: 'people', unit, grade, name, dept: d.id, post }).id
      })
      return { count: ids.length }
    })
  }
  if (path === 'unlock') {
    check(ctx.admin)
    return transaction(() => {
      byId('users', b.id)
      run('UPDATE users SET failures=0,locked=0 WHERE id=?', b.id)
      return {}
    })
  }
  if (path === 'preview-redraw' || path === 'redraw')
    return transaction(() => supplement(ctx, b, path === 'redraw'))
  if (path === 'lock') return transaction(() => lockDraw(ctx, b))
  if (['finish', 'void', 'record', 'export'].includes(path))
    return transaction(() => {
      const r = byId('records', b.id)
      if (path === 'finish' || path === 'void') {
        if (r.finished) fail('该记录已结束，不能再次操作', 409)
        if (path === 'finish') {
          check(ctx.canDraw && r.uid === u.id)
          if (typeof b.nonce !== 'string' || !/^[a-f0-9]{64}$/.test(b.nonce)) fail('随机值无效')
          finish(ctx, r, b.nonce)
          if (scheduler) setImmediate(() => scheduler.queue())
        } else {
          check(ctx.admin)
          const reason = str(b.reason, 200, 4)
          run('UPDATE records SET finished=?,reason=? WHERE id=?', Date.now(), reason, r.id)
          audit(ctx, '作废待抽取项目', { id: r.id, code: r.code, reason, seed: r.seed })
        }
      }
      return details(ctx, byId('records', b.id))
    })
  if (path === 'logs' || path === 'chain') {
    check(ctx.canDraw)
    if (path === 'chain') {
      const result = checkChain()
      return result
    }
    const query = '%' + str(b.q || '', 64, 0) + '%'
    const where = ` FROM logs l LEFT JOIN records r ON r.id=json_extract(l.detail,'$.id')
      LEFT JOIN logs last ON last.id=(${lastEvent('r.id')})
      WHERE l.id<=? AND l.action IN ${recordActions}
      AND (l.actor LIKE ? OR l.action LIKE ? OR r.code LIKE ? OR r.snapshot LIKE ? OR r.results LIKE ?
      OR json_extract(l.detail,'$.snapshot.reason') LIKE ? OR json_extract(l.detail,'$.results') LIKE ?)`
    const until = Number.isSafeInteger(b.until) ? b.until : one('SELECT max(id) n FROM logs').n
    const args = [until, query, query, query, query, query, query, query]
    const offset = Number.isSafeInteger(b.offset) ? Math.max(0, b.offset) : 0
    const items = all(
      "SELECT l.id,l.time,l.actor,l.ip,l.action,l.prev,l.hash,last.action='删除抽取记录' deleted,CASE WHEN l.action='删除抽取记录' THEN json_extract(l.detail,'$.reason') END deletionReason,r.id projectId,r.code,json_extract(r.snapshot,'$.name') project" +
        where +
        ' ORDER BY l.id DESC LIMIT 20 OFFSET ?',
      ...args,
      offset,
    )
    const { total } = one('SELECT count(*) total' + where, ...args)
    return { items, total, until }
  }
  if (path === 'visit') return {}
  fail('接口不存在', 404)
}
const files = new Map(
  ['index.html', 'verify.html', 'app.js', 'style.css', 'icons.svg', 'art.svg', 'logo.svg'].map((f) => [
    '/' + f,
    [
      { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' }[
        f.split('.')[1]
      ],
      readFileSync(new URL('./public/' + f, import.meta.url)),
    ],
  ]),
)
const handler = async (req, res) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
  )
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  const path = req.url.split('?')[0]
  const ctx = {
    ip:
      cloud && req.socket.remoteAddress === '127.0.0.1' && isIP(req.headers['x-real-ip'])
        ? req.headers['x-real-ip']
        : req.socket.remoteAddress,
    actor: '未登录',
    token: hash(
      req.headers.cookie?.match(new RegExp('(?:^|; *)' + cookieName + '=([a-f0-9]{64})(?:;|$)'))?.[1] ||
        '',
    ),
    res,
  }
  try {
    const file = files.get(path === '/' ? '/index.html' : path)
    if (req.method === 'GET' && file) {
      if (path === '/verify.html')
        res.setHeader('Content-Disposition', 'attachment; filename="verify.html"')
      res.setHeader('Content-Type', file[0] + '; charset=utf-8')
      return res.end(file[1])
    }
    if (req.method !== 'POST' || !path.startsWith('/api/')) fail('页面不存在', 404)
    check(req.headers['content-type'] === 'application/json' && req.headers['x-prp'] === '1')
    if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)
      fail('来源无效', 403)
    const upload = ['/api/redraw', '/api/preview-redraw', '/api/signed'].includes(path)
    if (upload) {
      const u = authenticate(ctx)
      check(!u.mustChange || ctx.acting)
    }
    const limit = upload ? 17 * 1024 * 1024 : 512 * 1024
    if (Number(req.headers['content-length']) > limit) fail('请求过大', 413)
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > limit) fail('请求过大')
    }
    let b
    try {
      b = JSON.parse(body)
    } catch {
      fail('无效请求')
    }
    if (!b || typeof b !== 'object') fail('无效请求')
    const out = await api(ctx, path.slice(5), b)
    if (res.writableEnded) return
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(out))
  } catch (e) {
    if (e.message.includes('UNIQUE constraint'))
      e = { status: 409, message: '编号、账号或归口部门名称已存在' }
    if (!e.status) console.error(e)
    const status = e.status || 500
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: e.status ? e.message : '操作失败，请检查输入或联系管理员' }))
  }
}
const server = tls
  ? https.createServer(
      {
        cert: readFileSync(join(root, 'config', 'server.crt')),
        key: readFileSync(join(root, 'config', 'server.key')),
        minVersion: 'TLSv1.2',
      },
      handler,
    )
  : http.createServer(handler)
server.listen(Number(process.env.PORT || 8088), root ? '0.0.0.0' : '127.0.0.1', function () {
  console.log((tls ? 'https' : 'http') + '://127.0.0.1:' + this.address().port)
  if (cloud) {
    scheduler = automatic(cloud, db)
    process.once('SIGTERM', () =>
      server.close(async () => {
        await scheduler.close()
        db.close()
        process.exit(0)
      }),
    )
    return
  }
  if (!root) return
  scheduler = automatic(root, db)
  const token = process.env.PRP_TOKEN
  atomic(join(root, 'logs', token + '.ready'), String(process.pid))
  const stop = setInterval(() => {
    if (!existsSync(join(root, 'logs', token + '.stop'))) return
    clearInterval(stop)
    server.close(async () => {
      await scheduler.close()
      db.close()
      process.exit(0)
    })
  }, 250)
})
