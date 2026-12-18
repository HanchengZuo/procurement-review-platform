import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { secret, verify } from '../draw.js'
import { pathToFileURL } from 'node:url'
mkdirSync('data', { recursive: true })
const dir = mkdtempSync('data/ui-')
const child = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, DATA_DIR: dir, PORT: '0', SECURE_COOKIE: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  let url
  for await (const line of child.stdout) {
    url = String(line).match(/http:\/\/127.0.0.1:\d+/)?.[0]
    if (url) break
  }
  browser = await chromium.launch({ channel: process.env.BROWSER || 'chrome', headless: true })
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const fill = (k, v) => page.fill('[name=' + k + ']', v)
  const click = (s) => page.click(s)
  const act = (s) => click('[data-act="' + s + '"]')
  const select = (k, v) => page.selectOption('[name=' + k + ']', String(v))
  const submit = () => click('form [type=submit]:visible')
  await page.goto(url)
  const pwd = readFileSync(dir + '/root-initial.txt', 'utf8').trim()
  await fill('username', 'root')
  await fill('password', pwd)
  await submit()
  const next = secret()
  await fill('old', pwd)
  await fill('password', next)
  await fill('repeat', next)
  await submit()
  await click('a[href="#users"]')
  await click('.heading button')
  await fill('name', '普通测试')
  await fill('username', 'review01')
  await fill('password', secret())
  await select('role', 'user')
  await click('dialog [type=submit]')
  await page.locator('dialog').waitFor({ state: 'hidden' })
  await act('choose-user')
  await page.fill('#target-search', 'review01')
  await click('#targets button')
  await page.waitForSelector('.return-root')
  assert.equal(await page.locator('a[href="#draw"]').count(), 1)
  await page.reload()
  await click('.return-root')
  await page.waitForSelector('a[href="#users"]')
  await click('a[href="#departments"]')
  for (const name of ['财务管理部', '采购管理部']) {
    await click('.heading button')
    await fill('name', name)
    await click('dialog [type=submit]')
    await page.locator('dialog').waitFor({ state: 'hidden' })
  }
  await click('a[href="#people"]')
  await act('batch')
  await fill(
    'rows',
    ['赵一', '田二', '钱三', '刘四', '王五', '陈六', '张七', '吴八']
      .map((name, i) =>
        [
          i + 1,
          name,
          '经理',
          '二级正职',
          i % 2 ? '采购管理部' : '财务管理部',
          i % 2 ? '示例公司上海销售分公司第一业务管理中心综合办公室' : '示例公司财务部',
        ].join('\t'),
      )
      .join('\n'),
  )
  await click('dialog [type=submit]')
  await page.waitForSelector('td strong')
  await click('a[href="#draw"]')
  await fill('name', '信息系统建设项目')
  await fill('code', 'IT-01')
  await fill('procurement', '询比采购')
  await fill('supervisor', '李监督')
  await fill('planned', '8')
  await fill('reviewAt', '2027-01-08T09:30')
  await fill('location', '总部三楼第一会议室')
  await fill('fixedCount', '2')
  await select('fixedDept0', 1)
  await select('fixedPerson0', 1)
  await select('fixedDept1', 2)
  await select('fixedPerson1', 2)
  await select('dept0', 1)
  await fill('count0', '2')
  await act('add')
  await select('dept1', 2)
  await submit()
  await click('dialog [type=submit]')
  await page.waitForSelector('[data-act=finish]')
  const commit = await page.locator('dialog code').first().textContent()
  await act('finish')
  const download = async (selector, file) => {
    const promise = page.waitForEvent('download')
    await click(selector)
    await (await promise).saveAs(dir + '/' + file)
  }
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url })
  async function checkImage(selector) {
    await page.evaluate(() => {
      document.querySelector('#toast').textContent = ''
      window.pastedImage = null
      document.addEventListener(
        'paste',
        async (event) => {
          event.preventDefault()
          const [blob] = event.clipboardData.files
          if (blob?.type === 'image/png') {
            const image = await createImageBitmap(blob)
            window.pastedImage = [image.width, image.height]
          }
        },
        { once: true },
      )
    })
    await click(selector)
    await page.waitForFunction(() =>
      document.querySelector('#toast').textContent.includes('通知图已复制'),
    )
    await page.keyboard.press('ControlOrMeta+v')
    await page.waitForFunction(() => window.pastedImage)
    const dimensions = await page.evaluate(() => window.pastedImage)
    assert.equal(dimensions[0], 1080)
    assert.ok(dimensions[1] > 850)
  }
  await click('dialog [data-act=redraw]')
  await click('input[value="1"][name=removed]')
  await click('input[value="2"][name=removed]')
  await fill('reason', '专家出差')
  assert.ok(await page.locator('#redraw [name=files]').evaluate((f) => f.required))
  const evidence = await page.screenshot()
  await page.setInputFiles('#redraw [name=files]', {
    name: '聊天截图.png',
    mimeType: 'image/png',
    buffer: evidence,
  })
  await page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) }),
    ])
  }, evidence.toString('base64'))
  await click('#redraw .paste-row button')
  await page.waitForSelector('.attachments > div:nth-child(2) canvas')
  await page.focus('#redraw [name=reason]')
  await page.keyboard.press('ControlOrMeta+v')
  await page.waitForSelector('.attachments > div:nth-child(3) canvas')
  assert.equal(await page.inputValue('#redraw [name=reason]'), '专家出差')
  await click('.attachments button')
  await click('.attachments button')
  const pasted = await page.locator('#redraw [name=files]').evaluate(async (input) => {
    const file = input.files[0]
    return { name: file.name, bytes: Array.from(new Uint8Array(await file.arrayBuffer())) }
  })
  assert.equal(pasted.name, '截图-2.png')
  await click('#redraw [type=submit]')
  await click('#execute-redraw [type=submit]')
  await page.waitForSelector('dialog [data-act=notice]')
  await page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype
    const original = proto.fillText
    proto.fillText = function (value, ...args) {
      ;(this.canvas.labels ??= []).push(value)
      return original.call(this, value, ...args)
    }
  })
  await click('dialog [data-act=notice]')
  await page.waitForSelector('#preview canvas')
  const getLabels = () => page.locator('#preview canvas').evaluate((c) => c.labels.join(''))
  const first = await getLabels()
  assert.ok(
    first.includes('2027-01-08') &&
      first.includes('09:30') &&
      first.includes('总部三楼第一会议室') &&
      first.includes('IT-01'),
  )
  const recipient = await page.locator('[name=recipient]').inputValue()
  await checkImage('dialog [data-act=copy-notice]')
  await download('dialog [data-act=save-notice]', 'image.png')
  assert.equal(readFileSync(dir + '/image.png').toString('ascii', 1, 4), 'PNG')
  await click('dialog [data-act=record]')
  await download('dialog [data-act=export]', 'report.json')
  await download('dialog a[download]', 'verify.html')
  const data = JSON.parse(readFileSync(dir + '/report.json'))
  assert.ok(verify(data))
  assert.equal(data.rounds.length, 1)
  assert.equal(data.current.length, 5)
  assert.ok(data.current.every((p) => p.id > 2))
  assert.equal(data.commit, commit)
  assert.equal(data.results.length, 5)
  assert.equal(data.results[0].id, 1)
  assert.equal(data.results.filter((p) => p.department === '采购管理部').length, 2)
  await act('close')
  assert.equal(data.snapshot.planned, 8)
  await click('main [data-act=notices]')
  await page.waitForSelector('[name=recipient]')
  assert.ok(await page.locator('[data-act=copy-notice]').isDisabled())
  assert.equal(await page.locator('[name=recipient] option').count(), 6)
  for (const p of data.current) {
    await select('recipient', p.id)
    const labels = await getLabels()
    for (const other of [...data.current, ...data.results])
      assert.equal(labels.includes(other.name), p.id === other.id)
  }
  await select('recipient', recipient)
  await checkImage('dialog [data-act=copy-notice]')
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }),
  )
  await download('dialog [data-act=copy-notice]', 'fallback.png')
  assert.deepEqual(readFileSync(dir + '/fallback.png'), readFileSync(dir + '/image.png'))
  await act('close')
  await click('main [data-act=sheet]')
  assert.match(await page.locator('#seal').innerText(), /李监督/)
  await download('#seal [type=submit]', 'sheet.pdf')
  assert.equal(readFileSync(dir + '/sheet.pdf').toString('ascii', 0, 5), '%PDF-')
  assert.equal(await page.locator('[data-act=redraw]').count(), 0)
  await download('dialog .history [data-act=document]', 'evidence.png')
  assert.deepEqual(readFileSync(dir + '/evidence.png'), Buffer.from(pasted.bytes))
  await act('close')
  await click('main [data-act=sign]')
  await page.setInputFiles('#signed [name=files]', dir + '/image.png')
  await click('#signed [type=submit]')
  await page.waitForSelector('.archive-panel .file-line')
  await download('.archive-panel .file-line [data-act=document]', 'scan.png')
  assert.deepEqual(readFileSync(dir + '/scan.png'), readFileSync(dir + '/image.png'))
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.locator('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await act('close')
  await click('main [data-act=delete-record]')
  await fill('reason', '重复立项')
  await click('#visibility [type=submit]')
  await page.waitForSelector('#list .empty')
  await select('filter', '已删除')
  await click('#search [type=submit]')
  await click('main [data-act=restore-record]')
  await click('#visibility [type=submit]')
  await page.waitForSelector('#list .empty')
  await select('filter', '已归档')
  await click('#search [type=submit]')
  await page.waitForSelector('main [data-act=sign]')
  await act('menu')
  await click('a[href="#logs"]')
  await page.waitForSelector('[data-act=chain]')
  await page.waitForSelector('#list tbody tr')
  assert.equal(await page.locator('#list tbody tr').count(), 7)
  assert.match(await page.locator('#list').innerText(), /执行随机抽取/)
  await act('chain')
  await page.waitForSelector('dialog h3')
  await page.goto(pathToFileURL(dir + '/verify.html').href)
  for (const valid of [true, false]) {
    if (!valid) data.results[1].name = '其他人'
    await page.setInputFiles('#file', {
      name: 'report.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    })
    await page.fill('#commit', commit)
    await click('button')
    await page.waitForFunction(() =>
      /复核失败|通过/.test(document.querySelector('#message').textContent),
    )
    const msg = await page.locator('#message').innerText()
    assert.equal(msg.includes('通过'), valid)
  }
  assert.deepEqual(errors, [])
  console.log('浏览器全流程与离线复核测试通过')
} finally {
  await browser?.close()
  if (child.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
  rmSync(dir, { recursive: true, force: true })
}
