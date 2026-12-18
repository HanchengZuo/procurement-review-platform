import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, existsSync, mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { secret, verify } from '../draw.js'
import { inspect } from '../scripts/storage.js'

test('从空库验证授权、名单锁定、抽取复算和审计', async (t) => {
  mkdirSync('data', { recursive: true })
  const dir = mkdtempSync('data/test-')
  const child = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, DATA_DIR: dir, PORT: '0', SECURE_COOKIE: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill()
      await once(child, 'exit')
    }
    rmSync(dir, { recursive: true, force: true })
  })
  let url
  for await (const line of child.stdout) {
    url = String(line).match(/http:\/\/127.0.0.1:\d+/)?.[0]
    if (url) break
  }
  assert.ok(url)
  function client() {
    let cookie = ''
    return async (path, b = {}, status = 200) => {
      const res = await fetch(url + '/api/' + path, {
        method: 'POST',
        body: JSON.stringify(b),
        headers: { cookie, 'Content-Type': 'application/json', 'X-PRP': '1' },
      })
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
      if (path === 'document' && res.ok) {
        assert.equal(res.status, status)
        return Buffer.from(await res.arrayBuffer())
      }
      const result = await res.json()
      assert.equal(res.status, status, path + ' ' + JSON.stringify(result).slice(0, 160))
      return result
    }
  }
  const admin = client(),
    op = client(),
    aud = client(),
    pwd = secret(),
    next = secret()
  const first = dir + '/root-initial.txt'
  const old = readFileSync(first, 'utf8').trim()
  await t.test('强制首次改密，禁用越权读取和静态文件泄露', async () => {
    assert.deepEqual(await admin('state'), {})
    assert.equal((await fetch(url + '/data/live/root-initial.txt')).status, 404)
    assert.equal((await admin('login', { username: 'root', password: old })).mustChange, 1)
    assert.equal((await admin('state')).people, undefined)
    await admin('logs', {}, 403)
    await admin('password', { old, password: pwd })
    assert.ok(!existsSync(first))
    await admin('save', { table: 'users', id: 1, name: '停用', active: false }, 400)
    for (const role of ['operator', 'auditor']) {
      await admin('save', { table: 'users', name: role, username: role, role: 'user', password: pwd })
    }
  })
  await t.test('连续错误五次冻结，管理员解冻，普通用户可抽取和复核', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await op('login', { username: 'operator', password: 'wrong' }, 400)
      if (i === 4) assert.match(r.error, /冻结/)
    }
    assert.match((await op('login', { username: 'operator', password: pwd }, 400)).error, /冻结/)
    await admin('unlock', { id: 2 })
    for (const [fn, username] of [
      [op, 'operator'],
      [aud, 'auditor'],
    ]) {
      await fn('login', { username, password: pwd })
      await fn('password', { old: pwd, password: next })
      await fn('save', { table: 'people' }, 403)
    }
    await op('logs')
    await aud('lock', {}, 409)
  })
  await t.test('仅 root 可切换，受目标权限约束，跨页旧身份不能写入', async () => {
    await op('switch', { id: 1 }, 403)
    await admin('switch', { id: 3 })
    const state = await admin('state')
    assert.equal(state.me.username, 'auditor')
    assert.equal(state.users, undefined)
    await admin('lock', { view: 3 }, 409)
    await admin('save', { table: 'departments', name: '过期' }, 409)
    await admin('password', { view: 3 }, 403)
    await admin('switch', { view: 3, id: 2 })
    await admin('logs', { view: 2 })
    await admin('switch', { view: 2, id: 1 })
    assert.equal((await admin('state')).me.username, 'root')
    assert.equal((await admin('logs')).total, 0)
  })
  const config = {
    planned: 9,
    procurement: '询比采购',
    supervisor: '监督甲',
    reviewAt: '2027-01-08T09:30',
    location: '第一会议室',
    code: 'A1',
    name: '采购测试',
    total: 4,
    fixed: 1,
    groups: [
      { dept: 1, count: 2 },
      { dept: 2, count: 1 },
    ],
  }
  let id, commit
  await t.test('批量导入回滚，名额校验，排除指定专家，快照锁定', async () => {
    for (const name of ['甲', '乙']) await admin('save', { table: 'departments', name })
    const rows = ['甲', '甲', '甲', '乙', '乙'].map((d, i) => ['候选' + i, '经理', '二级正职', d])
    await admin('batch', { rows: [...rows, rows[0]] }, 400)
    assert.equal((await admin('state')).people.length, 0)
    await admin('batch', { rows })
    config.revision = (await op('state')).revision
    await op('lock', { ...config, total: 3 }, 400)
    await op('lock', { ...config, groups: [{ dept: 1, count: 3 }] }, 400)
    for (const extra of [
      { procurement: '' },
      { supervisor: '  ' },
      { planned: 0 },
      { planned: 1.5 },
      { planned: '3' },
      { reviewAt: '2027-02-29T09:00' },
      { location: '  ' },
    ])
      await op('lock', { ...config, ...extra }, 400)
    const r = await op('lock', config)
    assert.equal(r.snapshot.planned, 9)
    assert.equal(r.snapshot.total, 4)
    id = r.id
    commit = r.commit
    assert.equal(r.seed, undefined)
    assert.equal(r.snapshot.fixed.grade, '二级正职')
    assert.ok(!('code' in r.snapshot.fixed))
    assert.equal(r.snapshot.groups[0].pool.length, 2)
    assert.ok(!r.snapshot.groups[0].pool.some((p) => p.id === 1))
    await op('lock', { ...config, code: 'a1' }, 409)
    await admin('save', { id: 1, name: '变更', table: 'departments', active: false })
    await op('lock', { ...config, code: 'A2' }, 409)
    assert.equal((await aud('record', { id })).snapshot.groups[0].department, '甲')
  })
  await t.test('并发提交只能一次成功，保存后可复算，改动数据则验证失败', async () => {
    await admin('finish', { id, nonce: secret() }, 403)
    const results = await Promise.allSettled([
      op('finish', { id, nonce: secret() }),
      op('finish', { id, nonce: secret() }),
    ])
    assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1)
    assert.match(results.find((x) => x.status === 'rejected').reason.message, /已结束/)
    const r = await aud('export', { id })
    assert.equal(r.commit, commit)
    assert.ok(verify(r))
    assert.equal(new Set(r.results.map((p) => p.id)).size, 4)
    assert.equal(r.results[0].method, '指定')
    r.results[1].id = 199
    assert.ok(!verify(r))
    await admin('void', { id, reason: '已完成不能作废' }, 409)
  })
  await t.test('待抽取作废、日志校验、禁止修改和删除历史', async () => {
    const data = await admin('state')
    const r = await op('lock', {
      ...config,
      code: 'A2',
      total: 1,
      fixed: 0,
      groups: [{ dept: 2, count: 1 }],
      revision: data.revision,
    })
    await admin('void', { id: r.id, reason: '项目终止' })
    await op('finish', { id: r.id, nonce: secret() }, 409)
    assert.ok((await aud('chain')).ok)
    const db = new DatabaseSync(dir + '/platform.sqlite')
    assert.throws(() => db.exec('DELETE FROM logs'), /immutable/)
    assert.throws(() => db.exec("UPDATE records SET seed='test'"), /immutable/)
    const all = db.prepare('SELECT * FROM logs').all()
    assert.deepEqual(
      all.map((l) => l.action),
      ['锁定抽取范围', '执行随机抽取', '锁定抽取范围', '作废待抽取项目'],
    )
    assert.equal((await aud('logs', { q: 'A2' })).total, 2)
    assert.ok(all.every((x) => !x.detail.includes(pwd) && !x.detail.includes(next)))
    db.close()
    await op('logout')
    assert.deepEqual(await op('state'), {})
  })

  await t.test('指定多人、反复补抽、过期操作、候选耗尽及凭证校验', async () => {
    await admin('batch', { rows: ['A', 'B', 'C'].map((v) => [v, '经理', '', '乙']) })
    const input = {
      planned: 9,
      procurement: '询比采购',
      supervisor: '监督甲',
      reviewAt: '2027-01-08T09:30',
      location: '第一会议室',
      code: 'A3',
      name: '补抽',
      revision: (await aud('state')).revision,
      fixed: [4, 5],
      groups: [{ dept: 2, count: 1 }],
    }
    await aud('lock', { ...input, fixed: [4, 4] }, 400)
    const { id, snapshot } = await aud('lock', input)
    assert.equal(snapshot.total, 3)
    assert.equal(snapshot.groups[0].pool.length, 3)
    const initial = await aud('finish', { id, nonce: secret() })
    const file = {
      name: '凭证.png',
      data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    }
    const req = { files: [file], id, removed: [4], round: 1, reason: '出差' }
    await aud('preview-redraw', { ...req, files: [] }, 400)
    await aud('preview-redraw', { ...req, files: [{ ...file, data: 'ZmFrZQ==' }] }, 400)
    await aud('preview-redraw', { ...req, reason: '  ' }, 400)
    await aud('preview-redraw', { ...req, removed: [99] }, 400)
    const other = client()
    await other('login', { username: 'operator', password: next })
    await other('preview-redraw', req, 403)
    const seen = new Set(initial.current.map((p) => p.id))
    for (let round = 1; round <= 2; round++) {
      const actor = round === 1 ? aud : admin
      const { commit, snapshot } = await actor('preview-redraw', req)
      const body = { ...req, commit, created: snapshot.created, nonce: secret() }
      await actor('redraw', { ...body, reason: '修改原因' }, 409)
      const r = await actor('redraw', body)
      await actor('redraw', body, 409)
      assert.ok(verify(r))
      assert.deepEqual(r.results, initial.results)
      assert.deepEqual(r.current.slice(1), initial.results.slice(1))
      assert.ok(!seen.has(r.current[0].id))
      seen.add(r.current[0].id)
      req.removed = [r.current[0].id]
      req.round++
    }
    await aud('preview-redraw', req, 400)
    const r = await aud('export', { id })
    assert.equal((await aud('logs', { q: '出差' })).total, 2)
    const db = new DatabaseSync(dir + '/platform.sqlite', { readOnly: true })
    assert.equal(inspect(db).records, 3)
    db.close()
    assert.equal(r.rounds.length, 2)
    assert.ok(verify(r))
    const seal = { id, confirm: true, commit: r.commit, round: 2 }
    await other('seal', seal, 403)
    await aud('seal', { ...seal, round: 1 }, 409)
    await aud('signed', { id, files: [file] }, 409)
    const sealed = await aud('seal', seal)
    assert.equal(sealed.confirmation.finished, r.rounds.at(-1).finished)
    assert.equal(sealed.confirmation.organizer, r.rounds.at(-1).snapshot.actor)
    await aud('seal', seal, 409)
    await admin('preview-redraw', req, 409)
    await admin('redraw', req, 409)
    assert.equal((await other('record', { id })).documents.length, 0)
    await other('document', { id, file: sealed.sealed.id }, 403)
    const pdf = await aud('document', { id, file: sealed.sealed.id })
    assert.equal(pdf.toString('ascii', 0, 5), '%PDF-')
    assert.deepEqual(pdf, await admin('document', { id, file: sealed.sealed.id }))
    const evidence = sealed.documents.find((f) => f.kind === 'evidence')
    assert.equal((await aud('document', { id, file: evidence.id })).toString('base64'), file.data)
    const signature = {
      ...file,
      data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN2sAAAAASUVORK5CYII=',
    }
    const archive = { id, sheet: sealed.sealed.id, files: [signature] }
    await other('signed', archive, 403)
    assert.ok((await aud('signed', archive)).signed)
    await aud('signed', archive, 400)
    const row = (await admin('state')).records.find((r) => r.id === id)
    const deletion = { id, code: row.code, version: row.version, reason: '重复立项' }
    await aud('delete-record', deletion, 403)
    await admin('save', {
      table: 'users',
      username: 'manager',
      name: '管理员乙',
      role: 'admin',
      password: pwd,
    })
    const manager = client()
    await manager('login', { username: 'manager', password: pwd })
    await manager('password', { old: pwd, password: next })
    await manager('delete-record', deletion, 403)
    await admin('switch', { id: 3 })
    assert.equal((await admin('state')).deletedRecords, undefined)
    await admin('delete-record', { ...deletion, view: 3 }, 403)
    await admin('switch', { view: 3, id: 1 })
    await admin('delete-record', { ...deletion, reason: ' ' }, 400)
    await admin('delete-record', { ...deletion, version: row.version - 1 }, 409)
    await admin('delete-record', deletion)
    const hidden = await aud('state')
    assert.equal(hidden.deletedRecords, undefined)
    assert.ok(!hidden.records.some((r) => r.id === id))
    for (const path of [
      'record',
      'export',
      'preview-redraw',
      'seal',
      'signed',
      'finish',
      'void',
      'document',
    ])
      await admin(path, { id, file: sealed.sealed.id }, 404)
    await aud('lock', input, 409)
    const removed = (await admin('state')).deletedRecords.find((r) => r.id === id)
    assert.equal(removed.deletionReason, deletion.reason)
    const restore = { id, code: row.code, version: removed.version }
    await manager('restore-record', restore, 403)
    await admin('restore-record', restore)
    await admin('delete-record', deletion, 409)
    assert.deepEqual(await aud('document', { id, file: sealed.sealed.id }), pdf)
    assert.ok((await aud('record', { id })).signed)
    await admin('preview-redraw', req, 409)
    const check = new DatabaseSync(dir + '/platform.sqlite')
    assert.equal(inspect(check).records, 3)
    assert.throws(() => check.exec('DELETE FROM documents'), /immutable/)
    assert.throws(() => check.exec('UPDATE documents SET round=0'), /immutable/)
    assert.throws(
      () => check.exec(`INSERT INTO logs(action,detail) VALUES('重新抽取','{"id":${id}}')`),
      /sealed/,
    )
    check.close()
    r.rounds[0].snapshot.reason = '篡改'
    assert.ok(!verify(r))
    assert.ok((await aud('chain')).ok)
  })
})
