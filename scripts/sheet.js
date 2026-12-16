import { existsSync } from 'node:fs'
import { join } from 'node:path'

const title = '评审专家随机抽取结果确认单'
const system = '采购评审专家抽取管理平台'
const date = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
const names = (people) => people.map((p) => p.name).join('、')
function processLines(record) {
  const fixed = names(record.results.filter((p) => p.method === '指定'))
  const random = names(record.results.filter((p) => p.method === '随机'))
  const lines = [
    date(record.finished) +
      '，' +
      record.organizer +
      ' 完成首次抽取。' +
      (fixed ? '指定专家为' + fixed + '。' : '') +
      '随机抽中' +
      random +
      '。',
  ]
  for (const { snapshot: s, finished, results } of record.rounds) {
    const changes = s.groups.map((g) => {
      const out = names(s.removed.filter((p) => p.department === g.department))
      const into = names(results.filter((p) => p.department === g.department))
      return out + '退出，补入' + into
    })
    lines.push(
      '第' +
        s.round +
        '次补抽（' +
        date(finished) +
        '），' +
        s.actor +
        ' 操作。原因：' +
        s.reason +
        '。' +
        changes.join('；') +
        '。' +
        (s.evidence?.length ? '已存凭证' + s.evidence.length + '份。' : '历史补抽未上传凭证。'),
    )
  }
  if (!record.rounds.length) lines.push('本项目未进行补抽。')
  return lines
}

function chooseFont(doc) {
  const windows = join(process.env.WINDIR || 'C:/Windows', 'Fonts')
  const fonts = [
    [process.env.PRP_PDF_FONT, process.env.PRP_PDF_FACE],
    [join(windows, 'simsun.ttc'), 'SimSun'],
    [join(windows, 'msyh.ttc'), 'MicrosoftYaHei'],
    ['/System/Library/Fonts/Supplemental/Songti.ttc', 'STSongti-SC-Regular'],
    ['/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', 'WenQuanYiZenHei'],
    ['/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc', 'NotoSerifCJKsc'],
  ]
  for (const [path, face] of fonts)
    if (path && existsSync(path)) {
      doc.font(path, face)
      return
    }
  throw Object.assign(Error('服务器缺少中文字体，项目尚未封存'), { status: 503 })
}

// Render entirely on the server. Freeze and archive only when the complete PDF exists.
export async function makeSheet(record, form) {
  const { default: PDFDocument } = await import('pdfkit')
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    bufferPages: true,
    info: { Title: title, Author: system },
  })
  chooseFont(doc)
  const chunks = []
  const result = new Promise((resolve, reject) => {
    doc.on('data', (b) => chunks.push(b))
    doc.once('end', () => resolve(Buffer.concat(chunks)))
    doc.once('error', reject)
  })
  const s = record.snapshot
  const width = 502,
    left = (doc.page.width - width) / 2,
    bottom = 787
  let y = 48
  const ink = '#181818'
  function wrap(value, w, size) {
    doc.fontSize(size)
    let line = '',
      len = 0
    const lines = []
    for (const c of value) {
      const advance = doc.widthOfString(c)
      if (len + advance > w - 1 && line) {
        lines.push(line)
        line = ''
        len = 0
      }
      line += c
      len += advance
    }
    lines.push(line)
    return lines
  }
  function text(value, x, top, size, bold = false) {
    doc.fontSize(size).fillColor(ink).lineWidth(0.25).strokeColor(ink)
    doc.text(value, x, top, {
      lineBreak: false,
      stroke: bold,
      fill: true,
      features: { vert: false, vrt2: false },
    })
  }
  function page() {
    doc.addPage()
    y = 46
    text(title + '（续）', left, y, 13, true)
    y += 24
  }
  function cells(values, widths, opts = {}) {
    const { size = 11.5, min = 31, center = false, bold = false, tint = false } = opts
    const leading = size * 1.44
    const grid = values.map((v, i) => wrap(v, widths[i] - 15, size))
    const h = Math.max(min, ...grid.map((lines) => lines.length * leading + 12))
    if (y + h > bottom) page()
    let x = left
    for (const [i, lines] of grid.entries()) {
      const w = widths[i]
      const rect = doc.rect(x, y, w, h).lineWidth(0.65)
      if (tint) rect.fillAndStroke('#f0f1f2', ink)
      else rect.stroke(ink)
      let top = y + (h - lines.length * leading) / 2 + size * 0.12
      for (const line of lines) {
        doc.fontSize(size)
        text(line, x + (center ? (w - doc.widthOfString(line)) / 2 : 7), top, size, bold)
        top += leading
      }
      x += w
    }
    y += h
  }
  const full = (v, opts) => cells([v], [width], opts)
  const pair = (a, b, opts) => cells([a, b], [251, 251], opts)
  full(title, { size: 18, min: 50, center: true, bold: true })
  full('项目名称：' + s.name)
  full('项目编号：' + s.code)
  pair('采购方式：' + form.procurement, '抽取时间：' + date(form.finished), { size: 11 })
  pair('抽取平台：' + system, '监督人员：' + form.supervisor, { size: 11 })
  pair(
    '组织人员：' + form.organizer,
    '项目预定人数：' +
      (s.planned ?? '未登记') +
      (s.planned ? ' 人' : '') +
      '     入选：' +
      s.total +
      ' 人',
    { size: 11 },
  )
  if (s.reviewAt)
    full('评审时间：' + s.reviewAt.replace('T', ' ') + '     评审地点：' + s.location, { size: 11 })
  const widths = [39, 78, 216, 72, 97]
  function heading() {
    cells(['序号', '专家姓名', '所在单位及部门', '产生方式', '能否参加'], widths, {
      center: true,
      bold: true,
      tint: true,
      size: 10.5,
      min: 33,
    })
  }
  const replacements = new Set(record.rounds.flatMap((r) => r.results.map((p) => p.id)))
  record.current.forEach((p, i) => {
    const values = [
      String(i + 1),
      p.name,
      form.units[i] || '未登记',
      replacements.has(p.id) ? '随机补抽' : p.method,
      '是　／　否',
    ]
    const h = Math.max(34, ...values.map((v, j) => wrap(v, widths[j] - 15, 11).length * 11 * 1.44 + 12))
    if (y + h + (i ? 0 : 33) > bottom) {
      page()
      heading()
    } else if (!i) heading()
    cells(values, widths, { size: 11, center: true, min: 34 })
  })
  if (y + 68 > bottom) page()
  full('抽取过程记录', { bold: true, tint: true, min: 29 })
  for (const entry of processLines(record)) {
    const lines = wrap(entry, width - 15, 10.5)
    while (lines.length) {
      if (y + 28 > bottom) page()
      const n = Math.min(lines.length, Math.floor((bottom - y - 12) / 15.12))
      const h = n * 15.12 + 12
      doc.rect(left, y, width, h).lineWidth(0.65).stroke(ink)
      lines.splice(0, n).forEach((v, i) => text(v, left + 7, y + 7 + i * 15.12, 10.5))
      y += h
    }
  }
  if (y + 133 > bottom) page()
  pair('组织人员签字：', '监督人员签字：', { min: 65 })
  full(
    '备注：本单以最终入选名单为准，时间均为北京时间。生成后项目封存，不再补抽。请组织人员、监督人员核对并签字，由抽取人上传签字件留档。',
    { size: 10.5, min: 49 },
  )
  const { count } = doc.bufferedPageRange()
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i)
    text('记录编号 ' + record.id + '    封存时间 ' + date(form.time), left, 803, 9)
    const label = '第 ' + (i + 1) + ' 页 / 共 ' + count + ' 页'
    text(label, left + width - doc.widthOfString(label), 803, 9)
  }
  doc.end()
  return result
}
