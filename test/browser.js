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
        [i + 1, name, '经理', '二级正职', i % 2 ? '采购管理部' : '财务管理部'].join('\t'),
      )
      .join('\n'),
  )
  await click('dialog [type=submit]')
  await page.waitForSelector('td strong')
  await click('a[href="#draw"]')
  await fill('name', '信息系统建设项目')
  await fill('code', 'IT-01')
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
      document.querySelector('#toast').textContent.includes('结果图已复制'),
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
  await fill('reason', '人员出差')
  await click('#redraw [type=submit]')
  await click('#execute-redraw [type=submit]')
  await page.waitForSelector('dialog [data-act=copy-result]')
  await checkImage('dialog [data-act=copy-result]')
  await download('dialog [data-act=save-result]', 'image.png')
  assert.equal(readFileSync(dir + '/image.png').toString('ascii', 1, 4), 'PNG')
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
  await checkImage('main [data-act=copy-result]')
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }),
  )
  await download('main [data-act=copy-result]', 'fallback.png')
  assert.deepEqual(readFileSync(dir + '/fallback.png'), readFileSync(dir + '/image.png'))
  await page.setViewportSize({ width: 390, height: 844 })
  await act('menu')
  await click('a[href="#logs"]')
  await page.waitForSelector('[data-act=chain]')
  await page.waitForSelector('#list tbody tr')
  assert.equal(await page.locator('#list tbody tr').count(), 3)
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
