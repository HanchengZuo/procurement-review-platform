import http from 'node:http'
import https from 'node:https'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { automatic } from './scripts/automatic.js'
import { atomic } from './scripts/storage.js'
import { readFileSync } from 'node:fs'
import { hash, secret, digest } from './draw.js'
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
const roles = ['admin', 'operator', 'auditor']
const root = process.env.PRP_HOME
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
function byId(table, id) {
  if (!Number.isSafeInteger(id)) fail('编号无效')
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
      audit(ctx, '目标账号不可用，自动返回 root', { id: target.id })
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
  ctx.canDraw = effective.role !== 'auditor'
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
    if (limit.n === 61) audit(ctx, '触发登录频率限制')
    fail('请求过于频繁，请稍后再试', 429)
  }
  const before = one('SELECT * FROM users WHERE username=?', username)
  const valid = await match(b.password, before?.password || dummy)
  const result = transaction(() => {
    const u = one('SELECT * FROM users WHERE username=?', username)
    if (!u || !u.active || u.password !== before?.password) {
      audit(ctx, '登录失败', { reason: u ? '账号不可用' : '账号不存在' })
      return { error: '账号或密码错误，或账号已停用' }
    }
    if (u.locked > Date.now()) {
      audit(ctx, '冻结期间尝试登录')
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
      audit(ctx, locked ? '登录失败并冻结' : '登录失败', { failures, locked })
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
    audit(ctx, '登录成功')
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
  audit(ctx, '读取工作台及人员库', { revision: data.revision })
  data.records = all(`SELECT id,uid,code,created,finished,reason,
    json_extract(snapshot,'$.name') name,json_extract(snapshot,'$.actor') actor,
    json_extract(snapshot,'$.total') total,json_extract(snapshot,'$.fixed.name') fixed
    FROM records ORDER BY id DESC`)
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
    v.code = str(b.code, 32)
    v.post = str(b.post || '', 40, 0)
    v.dept = byId('departments', b.dept).id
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
  audit(
    ctx,
    (before ? '编辑' : '新增') + { users: '用户', people: '评审人员', departments: '部门' }[table],
    { before, after: get(id), passwordReset: !!pw },
  )
  return { id }
}
function lockDraw(ctx, b) {
  check(ctx.canDraw)
  if (b.revision !== revision()) fail('人员库已更新，请刷新页面后重新核对名单', 409)
  const name = str(b.name, 100),
    code = str(b.code, 60).normalize('NFKC').trim().toUpperCase()
  if (!code) fail('请填写项目编号')
  if (one('SELECT id FROM records WHERE code=?', code)) fail('该项目编号已锁定，请在抽取记录中查看', 409)
  if (!Number.isInteger(b.total) || b.total < 1 || b.total > 1000 || !Array.isArray(b.groups))
    fail('人数无效')
  const fixed = b.fixed
    ? one(
        `SELECT p.id,p.name,p.code,p.post,d.name department,p.dept FROM people p
    JOIN departments d ON p.dept=d.id WHERE p.active AND d.active AND p.id=?`,
        b.fixed,
      )
    : null
  if (b.fixed && !fixed) fail('指定人员不可用')
  let total = fixed ? 1 : 0
  const seen = new Set()
  const groups = b.groups.map(({ dept, count }) => {
    const d = byId('departments', dept)
    if (!d.active || seen.has(dept) || !Number.isInteger(count) || count < 1)
      fail('请检查部门及抽取名额，同一部门请合并填写')
    seen.add(dept)
    const pool = all(
      'SELECT id,name,code,post FROM people WHERE dept=? AND active AND id!=? ORDER BY id',
      dept,
      fixed?.id || 0,
    )
    if (pool.length < count) fail(d.name + '可抽人数不足')
    total += count
    return { dept, department: d.name, count, pool }
  })
  if (total !== b.total || !groups.length) fail('分配名额需与总人数一致，且至少随机抽取 1 人')
  const snapshot = {
    version: 'PRP-1',
    code,
    name,
    total,
    actor: ctx.actor,
    created: Date.now(),
    fixed,
    groups,
  }
  const id = lock(ctx, snapshot)
  return report(byId('records', id))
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
      audit(ctx, target.username === 'root' ? '返回 root' : '切换用户', {
        operator: 'root',
        from: u.username,
        to: target.username,
        targetId: target.id,
      })
      return {}
    })
  }
  if (path === 'logout') {
    run('DELETE FROM sessions WHERE token=?', ctx.token)
    ctx.res.setHeader('Set-Cookie', cookie('', 0))
    audit(ctx, '退出登录')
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
      audit(ctx, '修改本人密码')
    })
    if (u.username === 'root') removeInitial()
    return {}
  }
  check(!u.mustChange || ctx.acting)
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
        if (!Array.isArray(row) || row.length < 3 || row.length > 4)
          fail('第 ' + (i + 1) + ' 行列数有误')
        const [code, name, department, post] = row
        const d = one('SELECT id FROM departments WHERE name=?', str(department, 40))
        if (!d) fail('第 ' + (i + 1) + ' 行部门不存在，请先新增对应部门')
        if (one('SELECT id FROM people WHERE code=?', str(code, 32)))
          fail('第 ' + (i + 1) + ' 行工号重复')
        return save(ctx, { table: 'people', code, name, dept: d.id, post }).id
      })
      audit(ctx, '批量导入评审人员', { ids })
      return { count: ids.length }
    })
  }
  if (path === 'unlock') {
    check(ctx.admin)
    return transaction(() => {
      const target = byId('users', b.id)
      run('UPDATE users SET failures=0,locked=0 WHERE id=?', b.id)
      audit(ctx, '解除账号冻结', {
        username: target.username,
        locked: target.locked,
        failures: target.failures,
      })
      return {}
    })
  }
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
      } else audit(ctx, path === 'export' ? '导出抽取凭证' : '查看抽取详情', { id: r.id, code: r.code })
      return { ...report(byId('records', b.id)), uid: r.uid }
    })
  if (path === 'logs' || path === 'chain') {
    check(ctx.admin || u.role === 'auditor')
    if (path === 'chain') {
      const result = checkChain()
      audit(ctx, '校验日志链', result)
      return result
    }
    const query = '%' + str(b.q || '', 64, 0) + '%'
    const where = ' FROM logs WHERE id<=? AND ( actor LIKE ? OR action LIKE ? OR detail LIKE ?)'
    const until = Number.isSafeInteger(b.until) ? b.until : one('SELECT max(id) n FROM logs').n
    const args = [until, query, query, query]
    const offset = Number.isSafeInteger(b.offset) ? Math.max(0, b.offset) : 0
    const items = all('SELECT *' + where + ' ORDER BY id DESC LIMIT 20 OFFSET ?', ...args, offset)
    const { total } = one('SELECT count(*) total' + where, ...args)
    audit(ctx, '查看操作日志', { offset, filtered: !!b.q })
    return { items, total, until }
  }
  if (path === 'visit') {
    if (['工作台', '发起抽取', '抽取记录', '评审人员库', '部门管理', '用户管理'].includes(b.page))
      audit(ctx, '访问' + b.page)
    return {}
  }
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
    ip: req.socket.remoteAddress,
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
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 100000) fail('请求过大')
    }
    let b
    try {
      b = JSON.parse(body)
    } catch {
      fail('无效请求')
    }
    if (!b || typeof b !== 'object') fail('无效请求')
    const out = await api(ctx, path.slice(5), b)
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(out))
  } catch (e) {
    if (e.message.includes('UNIQUE constraint'))
      e = { status: 409, message: '编号、账号或部门名称已存在' }
    if (!e.status) console.error(e)
    const status = e.status || 500
    if (status !== 401 && path.startsWith('/api/') && path !== '/api/login') {
      try {
        audit(ctx, '操作未完成', {
          path: path.slice(0, 80),
          status,
          reason: e.status ? e.message : '内部错误',
        })
      } catch {}
    }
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
server.listen(Number(process.env.PORT || 3080), root ? '0.0.0.0' : '127.0.0.1', function () {
  console.log((tls ? 'https' : 'http') + '://127.0.0.1:' + this.address().port)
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
