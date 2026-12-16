import { join, resolve, relative, dirname, isAbsolute, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  openSync,
  closeSync,
  rmSync,
  renameSync,
  copyFileSync,
  cpSync,
} from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { statfsSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { createServer } from 'node:net'
import { networkInterfaces } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { createInterface } from 'node:readline/promises'
import {
  atomic,
  defaults,
  describe,
  live,
  log,
  fileOf,
  mirror,
  readJson,
  settings,
  snapshot,
  unpack,
} from './storage.js'

process.umask(0o077)
const root = process.cwd()
const exe = process.env.PRP_EXE
const appDir = resolve(import.meta.dirname, '..')
const version = readJson(join(appDir, 'package.json')).version
const installed = join(root, 'data', 'version.json')
const transfer = join(root, 'incoming', 'transfer.prp')
const [action, arg] = process.argv.slice(2)
const file = (base, name) => join(base, 'logs', name)
const blocked = (base) => join(base, 'data', 'paused.txt')
const journal = (base) => join(base, 'data', 'switching.json')
const dbFile = (base) => fileOf(live(base))
function active(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code !== 'ESRCH'
  }
}
function status(base) {
  const path = file(base, 'process.json')
  if (!existsSync(path)) return
  const s = readJson(path)
  if (active(s.pid) || active(s.worker)) return s
}
function lock(base) {
  const path = file(base, 'manager.lock')
  mkdirSync(dirname(path), { recursive: true })
  if (existsSync(path)) {
    const pid = Number(readFileSync(path, 'utf8'))
    if (!pid || active(pid)) throw Error('有其他管理操作正在执行，请稍后重试')
    rmSync(path)
  }
  writeFileSync(path, String(process.pid), { flag: 'wx' })
  process.on('exit', () => {
    try {
      if (readFileSync(path, 'utf8') === String(process.pid)) rmSync(path)
    } catch {}
  })
}
async function ask(text) {
  if (exe) throw Error('操作需要手动确认，已安全取消')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return (await rl.question(text)).trim().replace(/^"|"$/g, '')
  } finally {
    rl.close()
  }
}
async function confirm(text) {
  if ((await ask(text + ' 输入 YES 继续：')) !== 'YES') throw Error('已取消')
}
function addresses() {
  const c = settings(live(root))
  const urls = [
    '127.0.0.1',
    ...Object.values(networkInterfaces())
      .flat()
      .filter((n) => !n.internal && n.family === 'IPv4')
      .map((n) => n.address),
  ]
  console.log('访问地址（第一项仅本机使用）')
  for (const ip of urls) console.log((c.https ? 'https' : 'http') + '://' + ip + ':' + c.port)
  if (existsSync(join(live(root), 'root-initial.txt')))
    console.log('账号 root，初始密码文件 data\\live\\root-initial.txt，首次登录请修改密码。')
}
async function supervise(token) {
  const state = file(root, 'process.json')
  const stop = file(root, token + '.stop')
  let crashes = 0
  for (;;) {
    if (existsSync(stop) || existsSync(blocked(root))) break
    const child = spawn(process.execPath, [join(appDir, 'server.js')], {
      stdio: 'inherit',
      windowsHide: true,
    })
    atomic(state, JSON.stringify({ pid: process.pid, worker: child.pid, token }))
    const begin = Date.now()
    const code = await new Promise((done, reject) => {
      child.once('exit', done)
      child.once('error', reject)
    })
    const ready = file(root, token + '.ready')
    if (!existsSync(ready) || existsSync(stop) || code === 0) break
    rmSync(ready, { force: true })
    if (Date.now() - begin > 60000) crashes = 0
    if (++crashes > 3) break
    atomic(file(root, 'crash.json'), JSON.stringify({ time: Date.now(), attempt: crashes }))
    console.error('服务异常退出，3 秒后重新启动', new Date())
    await delay(3000)
  }
  for (const name of ['process.json', token + '.ready', token + '.stop'])
    rmSync(file(root, name), { force: true })
}
async function stop(base = root) {
  const s = status(base)
  if (!s) return
  atomic(file(base, s.token + '.stop'), 'stop')
  for (let i = 0; i < 600; i++) {
    if (!active(s.pid) && !active(s.worker)) return
    await delay(100)
  }
  throw Error('服务正在处理请求或备份，未完成停止。请稍后重试，禁止强行复制数据库。')
}
async function start() {
  if (existsSync(blocked(root)))
    throw Error('旧机已暂停。确认其他副本未启用后，方可使用“解除停用”恢复运行。')
  if (existsSync(journal(root))) throw Error('发现未完成的数据切换，请先运行一键恢复。')
  if (status(root)) {
    console.log('平台已运行')
    addresses()
    return
  }
  if (existsSync(join(root, 'incoming', 'transfer.prp')) && !existsSync(dbFile(root)))
    throw Error('这是迁移包，请先运行一键恢复。')
  if (
    !existsSync(dbFile(root)) &&
    (existsSync(join(root, 'data', 'initialized')) ||
      existsSync(join(live(root), 'platform.sqlite-wal')) ||
      existsSync(join(live(root), 'root-initial.txt')))
  )
    throw Error('原数据库缺失，已阻止初始化空库，请从备份恢复。')
  mkdirSync(join(root, 'config'), { recursive: true })
  mkdirSync(live(root), { recursive: true })
  const cfg = settings(live(root))
  if (
    cfg.https &&
    (!existsSync(join(root, 'config', 'server.crt')) || !existsSync(join(root, 'config', 'server.key')))
  )
    throw Error('请先将服务器证书和私钥放入 config 目录')
  await checkPort(cfg.port)
  if (exe && existsSync(dbFile(root))) {
    const previous = existsSync(installed) ? readJson(installed).version : '0.0.0'
    if (previous.localeCompare(version, 'en', { numeric: true }) > 0)
      throw Error('程序版本低于数据目录版本，请换回新版 EXE')
    if (previous !== version) {
      const f = await snapshot(root, 'before-update')
      const temp = join(root, 'data', 'upgrade-check-' + randomUUID())
      try {
        await unpack(f, temp)
      } finally {
        rmSync(temp, { recursive: true, force: true })
      }
    }
  }
  if (!existsSync(join(live(root), 'settings.json')))
    atomic(join(live(root), 'settings.json'), JSON.stringify(defaults, null, 2))
  const token = randomUUID()
  const fd = openSync(file(root, 'server.log'), 'a')
  const child = spawn(process.execPath, [join(appDir, 'scripts', 'portable.js'), 'watch', token], {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', fd, fd],
    env: {
      ...process.env,
      DATA_DIR: live(root),
      DEMO: '0',
      PRP_HOME: root,
      PRP_TLS: cfg.https ? '1' : '0',
      PRP_TOKEN: token,
      PORT: String(cfg.port),
      SECURE_COOKIE: '0',
    },
  })
  child.unref()
  closeSync(fd)
  for (let i = 0; i < 200; i++) {
    if (existsSync(file(root, token + '.ready'))) {
      atomic(join(root, 'data', 'initialized'), '1')
      if (exe) atomic(installed, JSON.stringify({ version }))
      console.log('平台已启动，关闭本窗口不影响运行。')
      addresses()
      return
    }
    if (!active(child.pid)) break
    await delay(100)
  }
  if (active(child.pid)) await stop()
  throw Error('启动失败，请检查端口、证书和 logs/server.log')
}
function recoverSwitch() {
  const path = journal(root)
  if (!existsSync(path)) return
  const { old } = readJson(path)
  if (!/^previous-[a-f0-9-]+$/.test(old)) throw Error('切换记录无效')
  const previous = join(root, 'data', old)
  if (!existsSync(live(root)) && existsSync(previous)) renameSync(previous, live(root))
  rmSync(path)
}
async function restore(input, upgrade = false) {
  const folder = join(root, 'data')
  mkdirSync(folder, { recursive: true })
  recoverSwitch()
  const work = join(folder, 'staging-' + randomUUID())
  try {
    const meta = await unpack(input, work)
    console.log('已核验备份', new Date(meta.time).toLocaleString(), describe(meta.summary))
    if (existsSync(dbFile(root))) {
      if (upgrade) throw Error('新版本目录已有数据库，不能覆盖')
      if (!exe || process.env.PRP_CONFIRM !== 'yes')
        await confirm('当前电脑已有数据。恢复将切换至上述时间点，操作前自动备份现有库。')
    }
    await stop()
    if (existsSync(dbFile(root))) {
      try {
        await snapshot(root, 'before-restore')
      } catch (e) {
        console.error(e.message)
        await confirm('现有库无法通过备份校验。确认继续后将完整保留原数据目录，并切换到已验证的备份。')
        log(root, '保留异常原库并恢复已校验的备份')
      }
    }
    const old = 'previous-' + randomUUID()
    atomic(journal(root), JSON.stringify({ old }))
    try {
      if (existsSync(live(root))) renameSync(live(root), join(folder, old))
      renameSync(work, live(root))
      atomic(join(root, 'data', 'initialized'), '1')
    } finally {
      recoverSwitch()
    }
    log(root, '已恢复 ' + meta.id + '，原始数据 ' + describe(meta.summary))
  } finally {
    if (existsSync(work)) rmSync(work, { recursive: true, force: true })
  }
  if (existsSync(blocked(root))) {
    console.log('当前目录仍处于停用状态。')
    return
  }
  await start()
}
async function pause(base, kind) {
  if (!existsSync(dbFile(base))) throw Error('找不到原数据库，未执行切换')
  await stop(base)
  const backup = await snapshot(base, kind)
  return backup
}
function mark(base) {
  atomic(blocked(base), '该目录已迁移或更新，禁止两个副本同时运行。')
  log(base, '旧目录已暂停运行')
}
async function migrate() {
  const backup = await pause(root, 'migration')
  const dir = join(root, 'exports', 'PRP-' + Date.now())
  mkdirSync(join(dir, 'incoming'), { recursive: true })
  if (exe) copyFileSync(exe, join(dir, '采购评审专家抽取管理平台.exe'))
  else
    for (const name of readdirSync(root)) {
      if (['app', 'runtime'].includes(name) || /\.bat$|^使用说明\.txt$/.test(name))
        cpSync(join(root, name), join(dir, name), { recursive: true })
    }
  const transfer = join(dir, 'incoming', 'transfer.prp')
  copyFileSync(backup, transfer)
  const check = join(dir, 'check')
  await unpack(transfer, check)
  rmSync(check, { recursive: true, force: true })
  mark(root)
  if (exe) {
    console.log('已停用旧机。请复制整个迁移目录到新电脑并双击其中的 EXE。\n' + dir)
    return
  }
  console.log('请将整个迁移目录复制到新电脑，再双击“一键恢复”。请勿在旧机运行该副本。', dir)
  if (process.platform === 'win32') {
    const zip = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:PRP_EXPORT,($env:PRP_EXPORT+'.zip'),[IO.Compression.CompressionLevel]::Optimal,$true,[Text.Encoding]::UTF8)",
      ],
      { env: { ...process.env, PRP_EXPORT: dir } },
    )
    console.log(
      zip.status === 0
        ? '也可只复制 ' + dir + '.zip，完整解压后恢复。'
        : '系统未能生成 ZIP，请复制整个迁移目录。',
    )
  }
}
async function upgrade() {
  const from = arg || (await ask('请拖入旧版平台根目录并按回车：'))
  if (!from) throw Error('已取消')
  const base = resolve(from)
  if (existsSync(dbFile(root)) || existsSync(journal(root)) || existsSync(blocked(root)))
    throw Error('请在新解压的空目录运行升级')
  const separate = (p) => isAbsolute(p) || p.startsWith('..' + sep)
  if (!separate(relative(root, base)) || !separate(relative(base, root)))
    throw Error('新旧目录不能相同或互相包含')
  if (!existsSync(join(base, 'app', 'scripts', 'portable.js')))
    throw Error('请指定旧版免安装平台目录。早期源码版请使用备份恢复。')
  lock(base)
  const old = readJson(join(base, 'app', 'package.json'))
    .version.split('.')
    .map(Number)
  const next = readJson(join(root, 'app', 'package.json'))
    .version.split('.')
    .map(Number)
  const diff = old.findIndex((n, i) => n !== next[i])
  if (diff !== -1 && old[diff] > next[diff]) throw Error('不能用低版本覆盖高版本')
  const backup = await pause(base, 'before-update')
  for (const name of ['config', 'backups'])
    if (existsSync(join(base, name)))
      cpSync(join(base, name), join(root, name), { recursive: true, force: false, errorOnExist: true })
  mark(base)
  await restore(backup, true)
}
function autoLogin(enable) {
  const ps = `$ErrorActionPreference='Stop'
  $path=Join-Path ([Environment]::GetFolderPath('Startup')) 'ProcurementReviewPlatform.lnk'
  if($env:PRP_ENABLE -eq '1'){
    $link=(New-Object -ComObject WScript.Shell).CreateShortcut($path)
    $link.TargetPath=Join-Path $env:PRP_DIR 'runtime\\node.exe'
    $link.Arguments='app/scripts/portable.js start'
    $link.WorkingDirectory=$env:PRP_DIR
    $link.WindowStyle=7
    $link.Save()
  }elseif(Test-Path -LiteralPath $path){Remove-Item -LiteralPath $path}`
  if (process.platform !== 'win32') throw Error('仅限 Windows')
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    env: { ...process.env, PRP_ENABLE: enable ? '1' : '0', PRP_DIR: root },
  })
  if (result.status !== 0) throw Error('设置未完成，请检查 Windows 策略')
  console.log(enable ? '已启用当前 Windows 用户登录后启动' : '已关闭登录后启动')
}
function checkPort(port) {
  return new Promise((resolve, reject) => {
    const net = createServer()
    net.once('error', () => reject(Error('端口 ' + port + ' 已被占用或不可用，请在系统设置中修改')))
    net.listen(port, '0.0.0.0', () => net.close(resolve))
  })
}
function dashboard() {
  const cfg = settings(live(root)),
    s = status(root)
  const ready = s && file(root, s.token + '.ready')
  const running = !!(ready && existsSync(ready) && active(s.worker))
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter((n) => !n.internal && n.family === 'IPv4' && !n.address.startsWith('169.254.'))
    .map((n) => n.address)
  const stats = statfsSync(root)
  let people = 0,
    records = 0,
    last = 0
  if (existsSync(dbFile(root))) {
    const db = new DatabaseSync(dbFile(root), { readOnly: true })
    try {
      people = db.prepare('SELECT count(*) n FROM people').get().n
      records = db.prepare('SELECT count(*) n FROM records').get().n
    } finally {
      db.close()
    }
  }
  const folder = join(root, 'backups')
  if (existsSync(folder))
    for (const name of readdirSync(folder)) {
      const m = /-(\d{13})-[a-f0-9]{8}\.prp$/.exec(name)
      if (m) last = Math.max(last, Number(m[1]))
    }
  const crash = file(root, 'crash.json')
  console.log(
    JSON.stringify({
      ...cfg,
      people,
      records,
      addresses,
      running,
      last,
      started: running ? statSync(ready).mtimeMs : 0,
      free: stats.bavail * stats.bsize,
      initial: existsSync(join(live(root), 'root-initial.txt')),
      paused: existsSync(blocked(root)),
      incoming: existsSync(transfer) && !existsSync(dbFile(root)),
      crash: existsSync(crash) ? readJson(crash).time : 0,
    }),
  )
}
async function configure() {
  if (status(root)) throw Error('请先停止服务再修改设置')
  const c = settings(live(root)),
    input = JSON.parse(arg)
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535)
    throw Error('请输入 1 至 65535 的端口')
  await checkPort(input.port)
  if (!existsSync(dbFile(root)) && existsSync(join(root, 'data', 'initialized')))
    throw Error('未找到已有数据库')
  atomic(
    join(live(root), 'settings.json'),
    JSON.stringify({ ...c, port: input.port, daily: !!input.daily, draw: !!input.draw }, null, 2),
  )
  console.log('设置已保存')
}
async function execute() {
  if (action === 'watch') return supervise(arg)
  if (action === 'status') return dashboard()
  lock(root)
  switch (action) {
    case 'configure':
      return configure()
    case 'autostart':
      return autoLogin(true)
    case 'disable':
      return autoLogin(false)
    case 'start':
      return start()
    case 'stop':
      await stop()
      console.log('服务已停止')
      return
    case 'address':
      return addresses()
    case 'backup':
      return mirror(root, await snapshot(root, 'manual'))
    case 'migrate':
      return migrate()
    case 'restore': {
      const transfer = join(root, 'incoming', 'transfer.prp')
      const input =
        arg ||
        (!existsSync(dbFile(root)) && existsSync(transfer)
          ? transfer
          : await ask('请拖入 .prp 备份文件并按回车：'))
      if (!input) throw Error('已取消')
      return restore(resolve(input))
    }
    case 'upgrade':
      return upgrade()
    case 'resume':
      if (!existsSync(blocked(root))) throw Error('本机未被停用')
      if (!exe || process.env.PRP_CONFIRM !== 'yes')
        await confirm('仅当新副本尚未投入使用或已停止并核对数据后才可解除停用。')
      rmSync(blocked(root))
      log(root, '人工解除旧目录停用保护')
      return start()
    default:
      throw Error('无效操作')
  }
}
try {
  await execute()
} catch (e) {
  console.error('操作未完成：' + e.message)
  try {
    log(root, action + ' 失败 ' + e.message)
  } catch {}
  process.exitCode = 1
}
