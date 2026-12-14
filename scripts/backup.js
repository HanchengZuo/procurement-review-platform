import { backup, DatabaseSync } from 'node:sqlite'
import { resolve, join } from 'node:path'
import { existsSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { hash } from '../draw.js'
process.umask(0o077)
const folder = resolve(process.env.DATA_DIR || 'data/live')
if (!existsSync(join(folder, 'platform.sqlite'))) throw Error('未找到数据文件，请核对 DATA_DIR')
const { db, checkChain, audit, transaction } = await import('../database.js')
const destination = resolve(process.argv[2] || join(folder, 'backups'))
mkdirSync(destination, { recursive: true, mode: 0o700 })
const file = join(destination, 'procurement-' + Date.now() + '.sqlite')
transaction(() => {
  if (!checkChain().ok) throw Error('日志链异常，请先保全原始数据并联系管理员')
  audit({ actor: 'system', ip: 'local' }, '开始数据库备份', { file })
})
await backup(db, file)
const copy = new DatabaseSync(file)
copy.exec('DELETE FROM sessions')
const log = copy.prepare('SELECT id,hash FROM logs ORDER BY id DESC LIMIT 1').get()
if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
  throw Error('备份完整性校验失败')
copy.close()
const summary = { file, sha256: hash(readFileSync(file)), log }
writeFileSync(file + '.json', JSON.stringify(summary, null, 2))
console.log(summary)
