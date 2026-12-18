import { join } from 'node:path'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { snapshot, prune, mirror, log, atomic, readJson, live, settings } from './storage.js'

export function due(now, hour) {
  const d = new Date(now)
  d.setHours(hour, 0, 0, 0)
  if (d.getTime() > now) d.setDate(d.getDate() - 1)
  return d.getTime()
}
export function automatic(root, db) {
  const dir = live(root)
  const state = join(dir, 'automatic.json')
  const cfg = settings(dir)
  let last = existsSync(state) ? readJson(state) : { daily: 0, record: 0 }
  let running,
    again = false,
    timer,
    failed = false
  const pending = join(root, 'backups', 'pending')
  const report = (e) => {
    failed = true
    console.error(e)
    try {
      log(root, '自动备份异常 ' + e.message)
    } catch {}
  }
  async function run() {
    const record =
      db
        .prepare(
          "SELECT max(id) id FROM logs WHERE action IN ('执行随机抽取','重新抽取','生成确认单并封存','上传签字件','删除抽取记录','恢复抽取记录')",
        )
        .get().id || 0
    const daily = due(Date.now(), cfg.dailyHour)
    const kind =
      cfg.draw && record > last.record ? 'draw' : cfg.daily && daily > last.daily ? 'daily' : ''
    if (kind) {
      const file = await snapshot(root, kind)
      atomic(join(pending, file.split(/[\\/]/).pop()), '')
      const next = { daily: cfg.daily ? daily : last.daily, record, time: Date.now() }
      atomic(state, JSON.stringify(next))
      last = next
      prune(root, cfg.keepDays)
    }
    if (existsSync(pending))
      for (const name of readdirSync(pending)) {
        if (!/^(daily|draw)-\d+-[a-f0-9]{8}\.prp$/.test(name)) continue
        const file = join(root, 'backups', name)
        if (existsSync(file)) await mirror(root, file)
        rmSync(join(pending, name))
      }
    failed = false
  }
  function queue() {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      do {
        again = false
        await run().catch(report)
      } while (again)
    })().finally(() => (running = null))
    return running
  }
  timer = setInterval(queue, 60000)
  queue()
  return {
    queue,
    status: () => ({
      time: last.time,
      failed,
      days: cfg.keepDays,
      hour: cfg.dailyHour,
      daily: cfg.daily,
      draw: cfg.draw,
    }),
    async close() {
      clearInterval(timer)
      await running
    },
  }
}
