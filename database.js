import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { scryptSync, randomBytes, timingSafeEqual, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
import { digest, replay, secret, commitment, draw } from './draw.js'

export const folder = resolve(process.env.DATA_DIR || 'data/live')
process.umask(0o077)
mkdirSync(folder, { recursive: true, mode: 0o700 })
export const db = new DatabaseSync(join(folder, 'platform.sqlite'))
export const run = (sql, ...p) => db.prepare(sql).run(...p)
export const one = (sql, ...p) => db.prepare(sql).get(...p)
export const all = (sql, ...p) => db.prepare(sql).all(...p)
export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
const peopleSchema = `CREATE TABLE IF NOT EXISTS people(
 id INTEGER PRIMARY KEY,name TEXT NOT NULL,
 dept INTEGER NOT NULL REFERENCES departments(id),post TEXT NOT NULL,grade TEXT NOT NULL DEFAULT '',unit TEXT NOT NULL DEFAULT '',active INTEGER DEFAULT 1);
`
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL COLLATE NOCASE,name TEXT NOT NULL,
 role TEXT NOT NULL,password TEXT NOT NULL,active INTEGER DEFAULT 1,failures INTEGER DEFAULT 0,
 locked INTEGER DEFAULT 0,mustChange INTEGER DEFAULT 0, lastLogin INTEGER);
CREATE TABLE IF NOT EXISTS sessions(
 token TEXT PRIMARY KEY,uid INTEGER REFERENCES users(id),expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS departments(
 id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL,active INTEGER DEFAULT 1);
${peopleSchema}
CREATE TABLE IF NOT EXISTS records(
 id INTEGER PRIMARY KEY,code TEXT UNIQUE NOT NULL COLLATE NOCASE,uid INTEGER REFERENCES users(id),
 snapshot TEXT NOT NULL,seed TEXT NOT NULL,stamp TEXT NOT NULL,created INTEGER NOT NULL,
 nonce TEXT,results TEXT,finished INTEGER,reason TEXT);
CREATE TABLE IF NOT EXISTS logs(
 id INTEGER PRIMARY KEY,time INTEGER,actor TEXT,ip TEXT,action TEXT,detail TEXT,prev TEXT,hash TEXT);
CREATE TABLE IF NOT EXISTS documents(
 id INTEGER PRIMARY KEY,pid INTEGER NOT NULL REFERENCES records(id),
 kind TEXT NOT NULL CHECK(kind IN ('evidence','sheet','signed')), round INTEGER NOT NULL,
 actor TEXT NOT NULL,time INTEGER NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,
 sha TEXT NOT NULL,content BLOB NOT NULL);
CREATE INDEX IF NOT EXISTS docs_by_record ON documents(pid,kind);
CREATE UNIQUE INDEX IF NOT EXISTS one_sheet ON documents(pid) WHERE kind='sheet';
CREATE TRIGGER IF NOT EXISTS no_change_doc BEFORE UPDATE ON documents BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_doc BEFORE DELETE ON documents BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER IF NOT EXISTS sealed_draw BEFORE INSERT ON logs
WHEN NEW.action='重新抽取' AND EXISTS(SELECT 1 FROM documents WHERE pid=json_extract(NEW.detail,'$.id') AND kind='sheet')
 BEGIN SELECT RAISE(ABORT,'sealed'); END;
CREATE TRIGGER IF NOT EXISTS signed_after_sheet BEFORE INSERT ON documents
WHEN NEW.kind='signed' AND NOT EXISTS(SELECT 1 FROM documents WHERE pid=NEW.pid AND kind='sheet')
 BEGIN SELECT RAISE(ABORT,'not sealed'); END;
CREATE INDEX IF NOT EXISTS record_actions ON logs(action,json_extract(detail,'$.id'));
UPDATE users SET role='user' WHERE role IN ('operator','auditor');
CREATE INDEX IF NOT EXISTS redraw_project ON logs(json_extract(detail,'$.id')) WHERE action='重新抽取';
CREATE TRIGGER IF NOT EXISTS no_delete_log BEFORE DELETE ON logs BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER IF NOT EXISTS no_edit_log BEFORE UPDATE ON logs BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_draw BEFORE DELETE ON records BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER IF NOT EXISTS frozen BEFORE UPDATE ON records
WHEN OLD.finished IS NOT NULL OR OLD.snapshot!=NEW.snapshot OR OLD.seed!=NEW.seed OR OLD.stamp!=NEW.stamp
 OR OLD.uid!=NEW.uid OR OLD.code!=NEW.code OR OLD.created!=NEW.created OR OLD.id!=NEW.id
 BEGIN SELECT RAISE(ABORT,'immutable'); END;
`)
if (all('PRAGMA table_info(people)').some((c) => c.name === 'code')) {
  transaction(() => {
    db.exec(`ALTER TABLE people RENAME TO old_people;
 ${peopleSchema}
 INSERT INTO people(id,name,dept,post,active) SELECT id,name,dept,post,active FROM old_people;
 DROP TABLE old_people;`)
  })
}
if (!all('PRAGMA table_info(people)').some((c) => c.name === 'unit'))
  db.exec("ALTER TABLE people ADD COLUMN unit TEXT NOT NULL DEFAULT ''")
if (!all('PRAGMA table_info(sessions)').some((c) => c.name === 'acting')) {
  db.exec('ALTER TABLE sessions ADD COLUMN acting INTEGER REFERENCES users(id)')
}
export function audit(ctx, action, detail = {}) {
  // The portable backup tool may append an event from a separate process.
  if (db.isTransaction === false) return transaction(() => audit(ctx, action, detail))
  const prev = one('SELECT hash FROM logs ORDER BY id DESC LIMIT 1')?.hash || '0'.repeat(64)
  const data = [Date.now(), ctx.actor, ctx.ip, action, JSON.stringify(detail), prev]
  run(
    'INSERT INTO logs(time,actor,ip,action,detail,prev,hash) VALUES(?,?,?,?,?,?,?)',
    ...data,
    digest(data),
  )
}
export function checkChain() {
  let prev = '0'.repeat(64),
    count = 0
  for (const { id, time, actor, ip, action, detail, prev: p, hash } of db
    .prepare('SELECT * FROM logs ORDER BY id')
    .iterate()) {
    if (p !== prev || digest([time, actor, ip, action, detail, p]) !== hash || ++count !== id)
      return { ok: false, id }
    prev = hash
  }
  return { ok: true, count, head: prev }
}

const opts = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const derive = promisify(scrypt)
export async function encode(password, salt = secret()) {
  return salt + ':' + (await derive(password, salt, 64, opts)).toString('hex')
}
export async function match(password, encoded) {
  const actual = await encode(password, encoded.split(':')[0])
  return timingSafeEqual(Buffer.from(actual), Buffer.from(encoded))
}
export const initialFile = join(folder, 'root-initial.txt')

if (!one('SELECT id FROM users LIMIT 1')) {
  const password = randomBytes(18).toString('base64url')
  const salt = secret(),
    encoded = salt + ':' + scryptSync(password, salt, 64, opts).toString('hex')
  transaction(() => {
    run(
      'INSERT INTO users(username,name,role,password,mustChange) VALUES(?,?,?,?,?)',
      'root',
      '系统管理员',
      'admin',
      encoded,
      1,
    )

    writeFileSync(initialFile, password + '\n', { mode: 0o600, flag: 'wx' })
  })
  console.log('root 初始密码文件', initialFile)
}
export function removeInitial() {
  try {
    rmSync(initialFile, { force: true })
  } catch {
    console.warn('请手动删除初始密码文件', initialFile)
  }
}

export function lock(ctx, snapshot) {
  const seed = secret(),
    stamp = commitment(snapshot, seed)
  const { lastInsertRowid: id } = run(
    'INSERT INTO records(code,uid,snapshot,seed,stamp,created) VALUES(?,?,?,?,?,?)',
    snapshot.code,
    ctx.user.id,
    JSON.stringify(snapshot),
    seed,
    stamp,
    snapshot.created,
  )
  audit(ctx, '锁定抽取范围', { id, snapshot, commit: stamp })
  return id
}
export function finish(ctx, r, nonce) {
  const snapshot = JSON.parse(r.snapshot)
  const results = draw(snapshot, r.seed, nonce)
  const finished = Date.now()
  run(
    'UPDATE records SET nonce=?,results=?,finished=? WHERE id=? AND finished IS NULL',
    nonce,
    JSON.stringify(results),
    finished,
    r.id,
  )
  audit(ctx, '执行随机抽取', {
    id: r.id,
    code: r.code,
    commit: r.stamp,
    nonce,
    seed: r.seed,
    results,
    finished,
  })
}
export function report(r) {
  const data = {
    id: r.id,
    snapshot: JSON.parse(r.snapshot),
    commit: r.stamp,
    finished: r.finished,
    reason: r.reason,
  }
  if (r.finished) data.seed = r.seed
  if (r.results) {
    data.results = JSON.parse(r.results)
    data.nonce = r.nonce
    data.rounds = all(
      "SELECT detail FROM logs WHERE action='重新抽取' AND json_extract(detail,'$.id')=? ORDER BY id",
      r.id,
    ).map((row) => JSON.parse(row.detail))
    data.current = replay(data)
    data.verified = !!data.current
    data.organizer =
      one(
        "SELECT actor FROM logs WHERE action='执行随机抽取' AND json_extract(detail,'$.id')=? ORDER BY id LIMIT 1",
        r.id,
      )?.actor || data.snapshot.actor
    data.documents = all(
      'SELECT id,kind,round,actor,time,name,mime,sha FROM documents WHERE pid=? ORDER BY id',
      r.id,
    )
    data.sealed = data.documents.find((f) => f.kind === 'sheet') || null
    data.signed = data.documents.some((f) => f.kind === 'signed')
    if (data.sealed)
      data.confirmation = JSON.parse(
        one(
          "SELECT detail FROM logs WHERE action='生成确认单并封存' AND json_extract(detail,'$.id')=?",
          r.id,
        ).detail,
      ).form
  }
  return data
}
