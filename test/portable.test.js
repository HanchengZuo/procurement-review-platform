import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import {
  cpSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  existsSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { defaults, live, fileOf, prune, inspect } from '../scripts/storage.js'
import { secret } from '../draw.js'
import { due } from '../scripts/automatic.js'

const options = { encoding: 'utf8', timeout: 20000 }
function makeApp(dir, version) {
  mkdirSync(join(dir, 'app'), { recursive: true })
  for (const name of ['server.js', 'database.js', 'draw.js', 'public', 'scripts'])
    cpSync(name, join(dir, 'app', name), { recursive: true })
  writeFileSync(join(dir, 'app', 'package.json'), JSON.stringify({ type: 'module', version }))
}
function cli(dir, action, arg, ok = true, input = '') {
  const p = spawnSync(process.execPath, ['app/scripts/portable.js', action, ...(arg ? [arg] : [])], {
    cwd: dir,
    ...options,
    input,
  })
  assert.equal(p.status, ok ? 0 : 1, action + ' ' + p.stdout + p.stderr)
  return p.stdout
}
function summary(dir) {
  const db = new DatabaseSync(fileOf(live(dir)), { readOnly: true })
  try {
    return inspect(db)
  } finally {
    db.close()
  }
}
async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await delay(100)
  }
  throw Error('等待超时')
}
test('便携版停机迁移、备份、恢复、升级和防回退', async (t) => {
  mkdirSync('data', { recursive: true })
  const dir = resolve(mkdtempSync('data/portable-'))
  const original = join(dir, '旧 电脑'),
    upgraded = join(dir, '升级版'),
    mirror = join(dir, '异地副本')
  makeApp(original, '1.1.0')
  makeApp(upgraded, '1.2.0')
  let moved
  t.after(() => {
    for (const base of [original, moved, upgraded])
      if (base && existsSync(join(base, 'logs', 'process.json'))) cli(base, 'stop')
    rmSync(dir, { recursive: true, force: true })
  })
  const net = createServer().listen(0, '127.0.0.1')
  await once(net, 'listening')
  const port = net.address().port
  net.close()
  mkdirSync(mirror)
  mkdirSync(join(original, 'config'))
  writeFileSync(join(original, 'config', 'mirror.txt'), mirror)
  // Choose a free port on this test host without altering production defaults.
  const script = join(original, 'app', 'scripts', 'storage.js')
  writeFileSync(script, readFileSync(script, 'utf8').replace(/port:\s*8088/, 'port: ' + port))
  cli(original, 'start')
  const backups = join(original, 'backups')
  const items = (p, kind) => existsSync(p) && readdirSync(p).filter((name) => name.startsWith(kind))
  await waitFor(() => items(mirror, 'daily').length === 1)
  let cookie = ''
  async function api(path, b = {}) {
    const res = await fetch('http://127.0.0.1:' + port + '/api/' + path, {
      method: 'POST',
      headers: { cookie, connection: 'close', 'Content-Type': 'application/json', 'X-PRP': '1' },
      body: JSON.stringify(b),
    })
    const out = await res.json()
    assert.equal(res.status, 200, JSON.stringify(out))
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
    return out
  }
  const old = readFileSync(join(live(original), 'root-initial.txt'), 'utf8').trim()
  const password = secret()
  await api('login', { username: 'root', password: old })
  await api('password', { old, password })
  await api('save', { table: 'departments', name: '测试' })
  await api('batch', {
    rows: [
      ['一', '', '', '测试'],
      ['二', '', '', '测试'],
    ],
  })
  const revision = (await api('state')).revision
  const config = {
    planned: 9,
    procurement: '询比采购',
    supervisor: '监督甲',
    reviewAt: '2027-01-08T09:30',
    location: '第一会议室',
    revision,
    name: '测试',
    total: 1,
    groups: [{ dept: 1, count: 1 }],
  }
  const { id, commit } = await api('lock', { ...config, code: 'A' })
  const { results } = await api('finish', { id, nonce: secret() })
  await api('lock', { ...config, code: 'B' })
  await waitFor(() => items(mirror, 'draw').length === 1)
  const sealed = await api('seal', { id, commit, round: 0, confirm: true })
  const signed = await api('signed', {
    id,
    sheet: sealed.sealed.id,
    files: [
      {
        name: '签字.png',
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      },
    ],
  })
  await waitFor(() => items(mirror, 'draw').length >= 2)
  cli(original, 'backup')
  const manual = join(backups, items(backups, 'manual')[0])
  assert.ok(existsSync(manual))
  const bad = readFileSync(manual)
  bad[bad.length - 5] ^= 1
  const damaged = join(dir, 'damaged.prp')
  writeFileSync(damaged, bad)
  cli(original, 'restore', damaged, false)
  assert.equal((await api('state')).records.length, 2)
  cli(original, 'migrate')
  cli(original, 'start', null, false)
  moved = join(original, 'exports', readdirSync(join(original, 'exports'))[0])
  cli(moved, 'restore')
  assert.deepEqual(await api('state'), {})
  await api('login', { username: 'root', password })
  assert.deepEqual((await api('record', { id })).results, results)
  assert.deepEqual((await api('record', { id })).documents, signed.documents)
  assert.ok((await api('chain')).ok)
  assert.equal((await api('state')).people.length, 2)
  assert.equal(summary(moved).records, 2)
  await api('finish', { id: 2, nonce: secret() })
  cli(upgraded, 'upgrade', moved)
  cli(moved, 'start', null, false)
  assert.deepEqual(await api('state'), {})
  await api('login', { username: 'root', password })
  assert.ok((await api('record', { id: 2 })).verified)
  assert.deepEqual(summary(upgraded), summary(moved))
  assert.equal(summary(original).people, 2)
  cli(upgraded, 'restore', manual, true, 'YES\n')
  assert.equal(items(join(upgraded, 'backups'), 'before-restore').length, 1)
  assert.deepEqual(await api('state'), {})
  await api('login', { username: 'root', password })
  assert.equal((await api('record', { id: 2 })).finished, null)
  assert.deepEqual((await api('record', { id })).documents, signed.documents)
  cli(upgraded, 'stop')
  assert.ok(existsSync(join(upgraded, 'data', 'initialized')))
  // The embedded app is served out of a cache, with a separate permanent working directory.
  const cache = join(dir, 'cache')
  makeApp(cache, '1.3.0')
  const before = summary(upgraded)
  const consoleOp = (...args) => {
    const p = spawnSync(process.execPath, [join(cache, 'app/scripts/portable.js'), ...args], {
      cwd: upgraded,
      ...options,
      env: { ...process.env, PRP_EXE: join(upgraded, 'console.exe') },
    })
    assert.equal(p.status, 0, p.stderr + p.stdout)
    return p.stdout
  }
  const previousBackups = items(join(upgraded, 'backups'), 'before-update').length
  consoleOp('start')
  const status = JSON.parse(consoleOp('status'))
  assert.equal(status.port, port)
  assert.equal(status.running, true)
  assert.equal(status.people, 2)
  consoleOp('stop')
  assert.deepEqual(summary(upgraded), before)
  assert.equal(items(join(upgraded, 'backups'), 'before-update').length, previousBackups + 1)
  consoleOp('configure', JSON.stringify({ port, daily: false, draw: false }))
  assert.equal(JSON.parse(consoleOp('status')).draw, false)
  consoleOp('start')
  consoleOp('stop')
  assert.equal(items(join(upgraded, 'backups'), 'before-update').length, previousBackups + 1)
})
test('每日到点、开机补备与只清理过期自动备份', () => {
  const now = new Date(2026, 3, 14, 1, 59)
  assert.equal(due(+now, 2), +new Date(2026, 3, 13, 2))
  now.setMinutes(60)
  assert.equal(due(+now, 2), +now)
  const root = mkdtempSync('data/prune-')
  const folder = join(root, 'backups')
  mkdirSync(folder)
  try {
    for (const name of ['manual', 'daily', 'draw', 'migration', 'before-update'])
      writeFileSync(join(folder, name + '-1-01234567.prp'), '')
    prune(root, defaults.keepDays, +now)
    assert.equal(readdirSync(folder).length, 3)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
