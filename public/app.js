const $ = (s) => document.querySelector(s)
const app = $('#app'),
  dialog = $('dialog')
const site = '采购评审专家抽取管理平台'
const roles = { admin: '管理员', user: '普通用户' }
const pages = {
  home: ['工作台', 'layout-dashboard'],
  draw: ['发起抽取', 'shuffle'],
  records: ['抽取记录', 'history'],
  people: ['评审专家库', 'users'],
  departments: ['部门管理', 'building-2'],
  users: ['用户管理', 'user-cog'],
  logs: ['抽取日志', 'scroll-text'],
}
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const icon = (name, size = 18) =>
  `<svg class="icon" width="${size}" height="${size}" aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`
const button = (text, action, i = '', cls = 'primary', id = '') =>
  `<button type="button" class="${cls}" data-act="${action}" data-id="${id}">${i ? icon(i) : ''}${text}</button>`
const submit = (text, i = '') =>
  `<button class="primary" type="submit">${i ? icon(i) : ''}${text}</button>`
const brand = `<div class="brand"><img src="/logo.svg" alt="">${site}</div>`
const date = (t) => (t ? new Date(t).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }) : '—')
const day = (t) => date(t).slice(0, 10)
const status = (r) => (r.reason ? '已作废' : r.finished ? '已完成' : '待抽取')
const badge = (s, c = 'green') => `<span class="badge ${c}">${esc(s)}</span>`
const activeBadge = (v) => (v ? badge('已启用') : badge('已停用', 'gray'))
const field = (label, name, value = '', opts = '', type = 'text') =>
  `<label>${label}<input type="${type}" name="${name}" value="${esc(value)}" ${opts}></label>`
const options = (entries, value) =>
  entries
    .map(
      ([k, v]) =>
        `<option value="${esc(k)}" ${String(value) === String(k) ? 'selected' : ''}>${esc(v)}</option>`,
    )
    .join('')
const select = (label, name, entries, value) =>
  `<label>${label}<select name="${name}" required>${options(entries, value)}</select></label>`
const password = (label, name, auto = 'new-password', required = true) =>
  `<label>${label}<div class="input-wrap">${icon('lock-keyhole')}<input type="password" name="${name}" autocomplete="${auto}" placeholder="${auto === 'new-password' ? '至少 10 位' : '请输入密码'}" maxlength="128" ${required ? 'required' : ''}><button type="button" class="bare" aria-label="显示或隐藏密码" data-act="eye">${icon('eye-off')}</button></div></label>`
const actions = (label = '保存') =>
  `<div class="actions">${button('取消', 'close', '', 'secondary')}${submit(label)}</div>`
const table = (cols, rows, empty = '暂无数据') =>
  `<div class="table-wrap"><table><thead><tr>${cols.map((c) => '<th>' + c + '</th>').join('')}</tr></thead><tbody>${rows.length ? rows.map((row) => '<tr>' + row.map((v, i) => '<td data-label="' + esc(cols[i]) + '">' + v + '</td>').join('') + '</tr>').join('') : `<tr><td colspan="${cols.length}"><div class="empty">${icon('file-text', 32)}${empty}</div></td></tr>`}</tbody></table></div>`
let S,
  admin,
  canDraw,
  page = 'home',
  q = '',
  filter = '',
  offset = 0,
  toastTimer,
  draft,
  record,
  logs
const dept = (id) => S.departments.find((d) => d.id === id)
const personLabel = (p) => [p.name, p.post, p.grade].filter(Boolean).join(' · ')
const eligible = (p) => p.active && dept(p.dept)?.active
const pool = (id) => S.people.filter((p) => eligible(p) && p.dept === Number(id))
const go = (k) => {
  if (location.hash === '#' + k) route()
  else location.hash = k
}
function toast(text) {
  clearTimeout(toastTimer)
  const t = $('#toast')
  ;(dialog.open ? dialog : document.body).append(t)
  t.textContent = text
  t.className = 'show'
  toastTimer = setTimeout(() => (t.className = ''), 3500)
}
function close() {
  document.body.append($('#toast'))
  dialog.close()
}
function modal(title, content, wide = false) {
  close()
  dialog.className = wide ? 'wide' : ''
  dialog.innerHTML = `<div class="modal-head"><h2>${title}</h2><button class="bare" aria-label="关闭" data-act="close">${icon('x', 21)}</button></div><div class="modal-body">${content}</div>`
  dialog.showModal()
}
async function api(path, body = {}) {
  const res = await fetch('/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PRP': '1' },
    body: JSON.stringify({ ...body, view: S?.acting || 0 }),
  })
  const data = await res.json()
  if (!res.ok) {
    if (res.status === 401) {
      login()
      throw Error('请登录')
    }
    throw Error(data.error)
  }
  return data
}
function login(change = false) {
  close()
  S = null
  app.innerHTML = `<div class="login">
    <header>${brand}</header>
    <div class="login-main"><div class="intro"><img src="/art.svg" alt=""><h2>公开透明 · 随机抽取 · 全程留痕</h2></div>
    <form class="login-card" id="${change ? 'password' : 'login'}">
    <h1>${change ? '设置新密码' : '账号登录'}</h1><p>${change ? '首次登录请先修改初始密码' : '欢迎使用采购评审专家抽取管理平台'}</p>
    ${change ? password('初始密码', 'old', 'current-password') + password('新密码', 'password') + password('确认新密码', 'repeat') : `<label>账号<div class="input-wrap">${icon('user-round')}<input name="username" placeholder="请输入账号" required maxlength="32" autocomplete="username"></div></label>${password('密码', 'password', 'current-password')}`}
    <div class="error" role="alert"></div>${submit(change ? '确认修改' : '登 录')}
    ${change ? button('退出登录', 'logout', '', 'link') : `<small>${icon('shield-check', 16)}连续输错 5 次密码，账号将冻结 15 分钟</small>`}</form></div>
    </div>`
}
async function refresh() {
  S = await api('state')
  if (!S.me) {
    login()
    return false
  }
  if (S.me.mustChange && !S.acting) {
    login(true)
    return false
  }
  admin = S.me.role === 'admin'
  canDraw = !!roles[S.me.role]
  return true
}
async function route() {
  if (!S) return
  close()
  page = location.hash.slice(1)
  const allowed = (k) => Object.hasOwn(pages, k) && (k !== 'users' || admin) && (k !== 'draw' || canDraw)
  if (!allowed(page)) page = 'home'
  q = filter = ''
  offset = 0
  const nav = (title, keys) =>
    keys.some(allowed)
      ? `<small>${title}</small>` +
        keys
          .filter(allowed)
          .map(
            (k) =>
              `<a href="#${k}" class="${page === k ? 'selected' : ''}">${icon(pages[k][1], 19)}${pages[k][0]}</a>`,
          )
          .join('')
      : ''
  app.innerHTML = `<header class="top"><button data-act="menu" class="bare mobile" aria-label="导航">${icon('menu')}</button>${brand}<div class="spacer"></div>
    ${S.demo ? '<span class="demo">演示环境</span>' : ''}
    ${S.acting ? button('返回 root', 'switch-user', 'arrow-left', 'return-root', S.rootId) : ''}
    ${S.targets ? button('切换用户', 'choose-user', 'users', 'switch-btn') : ''}
    <button class="account bare" data-act="profile"><b>${esc(S.me.name[0])}</b><span>${esc(S.me.name)}</span>${icon('chevron-down', 15)}</button>
    <div id="profile" hidden><p>${esc(S.me.username)} · ${roles[S.me.role]}</p>${S.acting ? '<p>root 代操作中</p>' : button('修改密码', 'password', 'key-round', 'bare')}${button('退出登录', 'logout', 'log-out', 'bare')}</div></header>
    <aside>${nav('工作空间', ['home', 'draw', 'records'])}${nav('基础资料', ['people', 'departments'])}${nav('系统管理', ['users', 'logs'])}
    <div class="side-foot">${icon('shield-check', 17)} 抽取全程留痕</div></aside><div class="veil" data-act="menu"></div><main></main>`
  if (page === 'draw') {
    draft = {
      name: '',
      code: '',
      planned: '',
      reviewAt: '',
      location: '',
      fixed: [],
      groups: [{ dept: '', count: 3 }],
    }
    drawPage()
  } else if (page === 'home') home()
  else listPage()

  window.scrollTo(0, 0)
}
const title = (name, extra = '') => `<div class="heading"><h1>${name}</h1>${extra}</div>`
function recordsTable(rows) {
  return table(
    ['项目名称', '项目编号', '评审人数', '发起人', '发起时间', '状态', '操作'],
    rows.map((r) => [
      `<strong>${esc(r.name)}</strong>`,
      esc(r.code),
      r.total + ' 人',
      esc(r.actor.split(' (')[0]) + (r.actor.endsWith('[root 代操作]') ? ' · root 代操作' : ''),
      date(r.created).slice(0, 16),
      badge(
        r.rounds ? '已补抽 ' + r.rounds + ' 次' : status(r),
        r.reason ? 'gray' : r.finished ? 'green' : 'orange',
      ),
      button(r.uid === S.me.id && !r.finished ? '继续抽取' : '查看详情', 'record', '', 'link', r.id) +
        (r.finished && !r.reason && (admin || r.uid === S.me.id)
          ? button('重新抽取', 'redraw', '', 'link', r.id)
          : '') +
        (r.finished && !r.reason ? button('通知图', 'notices', '', 'link', r.id) : ''),
    ]),
    '暂无抽取记录',
  )
}
function home() {
  const today = day(Date.now())
  const done = S.records.filter((r) => r.finished && !r.reason)
  const stats = [
    ['可抽取专家', S.people.filter(eligible).length, '人', 'users', 'blue', 'people'],
    [
      '启用部门',
      S.departments.filter((d) => d.active).length,
      '个',
      'building-2',
      'teal',
      'departments',
    ],
    ['累计抽取', done.length, '次', 'file-check-2', 'violet', 'records'],
    [
      '本月抽取',
      done.filter((r) => day(r.finished).startsWith(today.slice(0, 7))).length,
      '次',
      'calendar-days',
      'amber',
      'records',
    ],
  ]
  $('main').innerHTML =
    title(
      '工作台',
      `<span class="date">${icon('calendar-days', 16)}${today.replace('-', ' 年 ').replace('-', ' 月 ')} 日</span>`,
    ) +
    `
    <section class="banner"><div><h2>评审专家抽取</h2><p>按部门随机抽取，支持指定多名评审专家，全程可追溯。</p>
    ${canDraw ? button('发起抽取', 'new', 'plus', 'white') : button('查看抽取记录', 'history', 'history', 'white')}</div><img src="/art.svg" alt=""></section>
    <div class="stats">${stats.map(([name, n, unit, i, c, k]) => `<a class="card stat" href="#${k}"><b class="${c}">${icon(i, 25)}</b><div>${name}<div><strong>${n}</strong> ${unit}</div></div></a>`).join('')}</div>
    ${S.backup ? `<div class="backup-state ${S.backup.failed ? 'warning' : ''}">${icon('database', 16)} ${S.backup.failed ? '自动备份或异地复制异常，请检查服务器 logs/maintenance.log' : S.backup.time ? '最近自动备份　' + date(S.backup.time) : '暂无自动备份'}<span>${[S.backup.daily ? '每日 ' + String(S.backup.hour).padStart(2, '0') + ':00' : '', S.backup.draw ? '抽取后备份' : ''].filter(Boolean).join(' · ') || '自动备份已关闭'} · 本地保留 ${S.backup.days} 天</span></div>` : ''}
    <section class="card"><div class="section-title"><h2>最近抽取记录</h2><a href="#records">查看全部 ${icon('chevron-right', 15)}</a></div>${recordsTable(S.records.slice(0, 6))}</section>`
}
const labels = { people: '评审专家', departments: '部门', users: '用户' }
function listPage() {
  const canEdit = admin && labels[page]
  const filters =
    page === 'people'
      ? S.departments.map((d) => [d.id, d.name])
      : page === 'records'
        ? ['待抽取', '已完成', '已作废'].map((x) => [x, x])
        : []
  $('main').innerHTML =
    title(
      pages[page][0],
      canEdit
        ? '<div class="manage">' +
            (page === 'people' ? button('批量导入', 'batch', '', 'secondary') : '') +
            button('新增' + labels[page], 'edit', 'plus') +
            '</div>'
        : page === 'logs'
          ? button('校验日志链', 'chain', 'shield-check')
          : '',
    ) +
    `
  <section class="card"><form id="search" class="toolbar"><div class="input-wrap">${icon('search')}<input aria-label="搜索" type="search" maxlength="64" name="q" placeholder="搜索${{ logs: '项目、操作人或评审专家', records: '项目名称、编号或发起人', people: '姓名、岗位或岗级', departments: '部门名称', users: '姓名或账号' }[page]}"></div>
  ${filters.length ? `<select aria-label="筛选" name="filter">${options([['', page === 'people' ? '全部部门' : '全部状态'], ...filters], '')}</select>` : ''}
  ${submit('查询')}${button('重置', 'reset', '', 'secondary')}</form><div id="list"></div></section>`
  renderList().catch((e) => toast(e.message))
}
async function renderList() {
  const target = $('#list')
  let total,
    content,
    size = page === 'logs' ? 20 : 12
  if (page === 'logs') {
    logs = await api('logs', { q, offset, until: offset ? logs?.until : undefined })
    total = logs.total
    content = table(
      ['项目名称', '项目编号', '操作时间', '操作人', '操作内容', '操作'],
      logs.items.map((r) => [
        esc(r.project),
        esc(r.code),
        date(r.time),
        esc(r.actor),
        esc(r.action),
        button('查看抽取记录', 'record', '', 'link', r.projectId),
      ]),
    )
  } else {
    const matches = (...values) => values.join(' ').toLowerCase().includes(q.toLowerCase())
    const rows = S[page].filter((r) => {
      if (page === 'records')
        return (!filter || status(r) === filter) && matches(r.name, r.code, r.actor)
      return (
        (!filter || r.dept === Number(filter)) &&
        matches(r.name, r.grade || '', r.post || '', r.username || '')
      )
    })
    total = rows.length
    const part = rows.slice(offset, offset + size)
    const edit = (r) => (admin ? button('编辑', 'edit', '', 'link', r.id) : '')
    if (page === 'records') content = recordsTable(part)
    if (page === 'people')
      content = table(
        ['姓名', '部门', '岗位', '岗级', '抽取状态', admin ? '操作' : ''],
        part.map((r) => [
          '<strong>' + esc(r.name) + '</strong>',
          esc(dept(r.dept).name),
          esc(r.post || '—'),
          esc(r.grade || '—'),
          eligible(r) ? badge('可抽取') : badge(r.active ? '部门已停用' : '已停用', 'gray'),
          edit(r),
        ]),
      )
    if (page === 'departments')
      content = table(
        ['部门名称', '在库人数', '可抽人数', '状态', admin ? '操作' : ''],
        part.map((r) => [
          esc(r.name),
          S.people.filter((p) => p.dept === r.id).length,
          pool(r.id).length,
          activeBadge(r.active),
          edit(r),
        ]),
      )
    if (page === 'users')
      content = table(
        ['姓名', '账号', '角色', '最近登录', '状态', '操作'],
        part.map((r) => [
          esc(r.name),
          esc(r.username),
          roles[r.role],
          date(r.lastLogin),
          r.locked > Date.now() ? badge('已冻结', 'orange') : activeBadge(r.active),
          (r.username === 'root' || r.id === S.me.id ? '—' : edit(r)) +
            (r.locked > Date.now() ? button('解冻', 'unlock', '', 'link', r.id) : ''),
        ]),
      )
  }
  target.innerHTML =
    content +
    `<div class="pager">共 ${total} 条 ${offset ? button('上一页', 'prev', '', 'secondary') : ''} ${Math.floor(offset / size) + 1} / ${Math.ceil(total / size) || 1} ${offset + size < total ? button('下一页', 'next', '', 'secondary') : ''}</div>`
}
function edit(id) {
  const r = S[page].find((v) => v.id === id) || {}
  if (page === 'people' && !S.departments.length) return toast('请先在部门管理中新增部门')
  modal(
    (id ? '编辑' : '新增') + labels[page],
    `<form id="edit" data-id="${id}">
  ${field(page === 'departments' ? '部门名称' : '姓名', 'name', r.name, 'required maxlength="40"')}
  ${
    page === 'people'
      ? select(
          '所属部门',
          'dept',
          S.departments.map((d) => [d.id, d.name + (d.active ? '' : '（已停用）')]),
          r.dept,
        ) +
        field('岗位（选填）', 'post', r.post, 'maxlength="40"') +
        field('岗级（选填）', 'grade', r.grade, 'maxlength="40"')
      : ''
  }
  ${page === 'users' ? field('登录账号', 'username', r.username, 'required maxlength="32" ' + (id ? 'readonly' : '')) + select('角色', 'role', Object.entries(roles), r.role || 'user') + password(id ? '重置密码（留空则不修改）' : '初始密码', 'password', 'new-password', !id) + '<p>新设密码需在下次登录时修改。编辑用户会使其原有登录失效。</p>' : ''}
  ${select(
    '状态',
    'active',
    [
      [1, '启用'],
      [0, '停用'],
    ],
    r.active ?? 1,
  )}
  ${page === 'departments' ? '<p>停用后，该部门全部专家将暂停参与新抽取。</p>' : ''}
  ${actions()}</form>`,
  )
}
const schedule = (s) =>
  s.reviewAt
    ? `<p>项目预定人数　${esc(s.planned)} 人　·　评审时间（北京时间）　${esc(s.reviewAt.replace('T', ' '))}</p><p>评审地点　${esc(s.location)}</p>`
    : '<p>历史项目未登记预定人数、评审时间及地点。</p>'
function drawPage() {
  $('main').innerHTML =
    title('发起抽取', button('抽取规则', 'rules', 'circle-help', 'link')) +
    `
  <form class="card setup" id="draw">
  <section><h2><b>1</b>项目基本信息</h2>
    <div class="grid">${field('项目名称', 'name', draft.name, 'required maxlength="100" placeholder="请输入采购项目名称"')}${field('项目编号', 'code', draft.code, 'required maxlength="60" placeholder="每个项目编号仅可使用一次"')}</div>
    <div class="grid">${field('项目预定人数', 'planned', draft.planned, 'required min="1" step="1" placeholder="仅作记录，不限制抽取人数"', 'number')}${field('评审时间（北京时间）', 'reviewAt', draft.reviewAt, 'required min="1000-01-01T00:00" max="9999-12-31T23:59"', 'datetime-local')}</div>
    <div class="venue">${field('评审地点', 'location', draft.location, 'required maxlength="160" placeholder="请填写详细地址及会议室"')}</div>
  </section>
  <section><h2><b>2</b>指定评审专家 <small>选填，未指定时填 0</small></h2><div class="grid">${field('指定人数', 'fixedCount', 0, 'required min="0" max="' + Math.min(999, S.people.filter(eligible).length) + '"', 'number')}</div><div id="fixed"></div></section>
  <section><h2><b>3</b>分配随机抽取名额</h2><div id="groups"></div>
  ${button('添加部门', 'add', 'plus', 'link')}</section>
  <section class="foot"><div id="summary"></div>${submit('核对抽取范围', 'arrow-right')}</section></form>`
  renderGroups()
}
function renderGroups() {
  const d = draft
  const deps = S.departments.filter((dep) => dep.active && pool(dep.id).length)
  const choices = [['', '请选择部门'], ...deps.map((dep) => [dep.id, dep.name])]
  const selected = new Set(d.fixed.map((f) => Number(f.id)))
  $('#fixed').innerHTML = d.fixed
    .map(
      (f, i) =>
        `<div class="grid">${select('所在部门 ' + (i + 1), 'fixedDept' + i, choices, f.dept)}${select(
          '指定专家 ' + (i + 1),
          'fixedPerson' + i,
          [
            ['', '请选择专家'],
            ...pool(f.dept)
              .filter((p) => !selected.has(p.id) || p.id === Number(f.id))
              .map((p) => [p.id, personLabel(p)]),
          ],
          f.id,
        )}</div>`,
    )
    .join('')
  $('#groups').innerHTML = d.groups
    .map((g, i) => {
      const available = availablePool(g.dept)
      return `<div class="group">${select(
        '抽取部门',
        'dept' + i,
        choices.filter(
          ([id]) => !id || !d.groups.some((other) => other !== g && Number(other.dept) === id),
        ),
        g.dept,
      )}
    ${field('抽取人数', 'count' + i, g.count, 'required min="1" max="1000"', 'number')}
    <div class="availability">${g.dept ? button('可抽 ' + available.length + ' 人', 'pool', 'users', 'link', i) : '请选择有可用专家的部门'}</div>
    ${d.groups.length > 1 ? button('移除', 'remove', 'trash-2', 'bare', i) : ''}</div>`
    })
    .join('')
  $('[data-act="add"]').disabled = d.groups.length >= deps.length
  if (!deps.length)
    $('#groups').innerHTML += '<p class="notice">尚无可用专家，请先启用部门并添加评审专家。</p>'
  summarize()
}
const availablePool = (id) => pool(id).filter((p) => !draft.fixed.some((f) => Number(f.id) === p.id))
const assigned = () => draft.groups.reduce((n, g) => n + Number(g.count), draft.fixed.length)
function summarize() {
  const ready =
    draft.fixed.every((f) => f.id) &&
    draft.groups.every(
      (g) => g.dept && Number(g.count) > 0 && availablePool(g.dept).length >= Number(g.count),
    ) &&
    assigned() <= 1000
  $('#summary').innerHTML =
    `评审总人数 <strong>${assigned()}</strong> 人　指定 ${draft.fixed.length} 人　随机 ${assigned() - draft.fixed.length} 人　${ready ? badge('名额已分配') : badge('待核对专家', 'orange')}`
}
function review() {
  const d = draft
  if (assigned() > 1000) return toast('评审总人数不能超过 1000 人')
  const names = d.fixed.map((f) => {
    const p = S.people.find((p) => p.id === Number(f.id))
    return dept(p.dept).name + ' · ' + personLabel(p)
  })
  const rows = []
  for (const g of d.groups) {
    const group = dept(Number(g.dept)),
      people = availablePool(g.dept)
    if (people.length < Number(g.count)) return toast(group.name + '可抽人数不足')
    rows.push([esc(group.name), people.length, g.count, esc(people.map((p) => p.name).join('、'))])
  }
  modal(
    '核对抽取范围',
    `<form id="confirm"><h3>${esc(d.name)} · ${esc(d.code)}</h3>
  ${schedule(d)}<p>实际抽取共 ${assigned()} 人，${names.length ? '指定 ' + esc(names.join('、')) : '全部随机抽取'}</p>
  ${table(['部门', '可抽人数', '名额', '候选专家'], rows)}
  <div class="notice">确认后将锁定名单和名额，项目编号不可重复使用。请核对无误后继续。</div>
  ${actions('确认并锁定')}</form>`,
    true,
  )
}
const rules = `<div class="prose"><h3>1　确定抽取范围</h3><p>可指定多名评审专家，系统自动合计人数，其余按部门分配，至少随机抽取 1 人。停用专家、停用部门和已指定专家不参与随机抽取。</p>
<h3>2　锁定候选名单</h3><p>按专家库内部编号从小到大固定名单。服务器生成 256 位随机种子，先公布与名单绑定的 SHA-256 承诺值。可在执行前复制留存。</p>
<h3>3　执行与复核</h3><p>点击执行时，浏览器再生成 256 位随机数。系统合并双方随机输入，使用 HMAC-SHA256 生成随机值，按部门依次等概率抽取，命中后移出候选池。执行后公布双方随机值和每一步的命中位置，可导出凭证离线复算。</p><h3>4　重新抽取</h3><p>发起人或管理员勾选无法参加的专家并填写原因后，从原部门剩余候选人中随机补齐。历次入选者不会再次入选，历史记录全部保留。</p></div>`
// Only the selected recipient and project fields enter the image renderer.
function noticeCanvas(s, person) {
  const ctx = document.createElement('canvas').getContext('2d')
  const font = (size, bold = false) =>
    (bold ? '600 ' : '400 ') + size + 'px "PingFang SC","Microsoft YaHei",sans-serif'
  function wrap(value, width, size, bold = false) {
    ctx.font = font(size, bold)
    const lines = ['']
    for (const char of value) {
      const i = lines.length - 1
      if (ctx.measureText(lines[i] + char).width > width) lines.push(char)
      else lines[i] += char
    }
    return lines
  }
  const titleLines = wrap(s.name, 944, 44, true)
  const codes = wrap('项目编号　' + s.code, 944, 28)
  const header = 200 + titleLines.length * 60 + codes.length * 42
  const greeting = wrap(person.name + '，您好！', 944, 44, true)
  const venue = wrap(s.location || '另行通知', 860, 38, true)
  const panel = header + greeting.length * 60 + 185
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = panel + venue.length * 54 + 414
  const c = canvas.getContext('2d')
  const ink = '#132949',
    gray = '#586c88',
    blue = '#1858d8'
  function box(x, y, w, h, color, radius = 0) {
    c.fillStyle = color
    c.beginPath()
    if (radius && c.roundRect) c.roundRect(x, y, w, h, radius)
    else c.rect(x, y, w, h)
    c.fill()
  }
  function text(value, x, y, size, color = ink, bold = false, align = 'left') {
    c.font = font(size, bold)
    c.fillStyle = color
    c.textAlign = align
    c.textBaseline = 'middle'
    c.fillText(value, x, y)
  }
  box(0, 0, 1080, canvas.height, '#fff')
  const gradient = c.createLinearGradient(0, 0, 1080, 220)
  gradient.addColorStop(0, '#1747bd')
  gradient.addColorStop(1, '#3181f9')
  box(0, 0, 1080, header, gradient)
  c.strokeStyle = '#ffffff20'
  c.lineWidth = 2
  for (let i = 0; i < 10; i++) {
    c.beginPath()
    c.arc(1110, 0, 140 + i * 18, 0, Math.PI * 2)
    c.stroke()
  }
  text('采购评审通知', 64, 66, 38, '#fff', true)
  text('仅限本人查阅', 1016, 66, 26, '#eaf2ff', false, 'right')
  box(64, 108, 952, 2, '#ffffff45')
  titleLines.forEach((v, i) => text(v, 64, 166 + i * 60, 44, 'white', true))
  codes.forEach((v, i) => text(v, 64, 166 + titleLines.length * 60 + i * 42, 28, '#e0edff'))
  greeting.forEach((v, i) => text(v, 64, header + 80 + i * 60, 44, ink, true))
  text(
    person.method === '指定' ? '您已被指定为本项目的评审专家。' : '您已被抽中担任本项目的评审专家。',
    64,
    panel - 68,
    36,
  )
  box(64, panel, 952, 239 + venue.length * 54, '#eff5ff', 24)
  text('评审时间（北京时间）', 108, panel + 54, 28, blue, true)
  text(s.reviewAt?.replace('T', '  ') || '另行通知', 108, panel + 113, 42, ink, true)
  box(108, panel + 159, 864, 2, '#d8e5f9')
  text('评审地点', 108, panel + 208, 28, blue, true)
  venue.forEach((v, i) => text(v, 108, panel + 265 + i * 54, 38, ink, true))
  text('请按时参加评审。如无法出席，请及时联系项目经办人。', 64, canvas.height - 110, 32)
  text(site, 64, canvas.height - 48, 25, gray)
  return canvas
}
function notices(r, selected) {
  if (!r.verified) throw Error('抽取结果未通过复核')
  record = r
  const recipients = r.current.map((p) => [
    p.id,
    p.name + ' · ' + p.department + (p.post ? ' · ' + p.post : ''),
  ])
  modal(
    '评审通知图',
    `${select('收件专家', 'recipient', [['', '请选择一名专家'], ...recipients], selected || '')}
 <div id="preview"></div>
 <div class="actions result-actions">${button('返回详情', 'record', '', 'secondary', r.id)}${button('下载', 'save-notice', 'download', 'secondary')}${button('复制通知图', 'copy-notice', 'copy')}</div>`,
  )
  const picker = dialog.querySelector('select')
  function update() {
    const person = r.current.find((p) => p.id === Number(picker.value))
    for (const button of dialog.querySelectorAll('[data-act$="-notice"]')) button.disabled = !person
    $('#preview').replaceChildren()
    if (person) $('#preview').append(noticeCanvas(r.snapshot, person))
  }
  picker.onchange = update
  update()
}
async function shareNotice(download) {
  const id = record.id
  const recipient = Number(dialog.querySelector('select').value)
  const person = record.current.find((p) => p.id === recipient)
  if (!person) throw Error('请选择收件专家')
  const png = api('record', { id }).then((fresh) => {
    const current = fresh.current?.find((p) => p.id === recipient)
    if (!fresh.verified || !current) throw Error('该专家已不在当前名单，请重新打开通知图')
    return new Promise((resolve, reject) =>
      noticeCanvas(fresh.snapshot, current).toBlob(
        (blob) => (blob ? resolve(blob) : reject(Error('通知图生成失败'))),
        'image/png',
      ),
    )
  })
  if (!download && navigator.clipboard?.write && window.ClipboardItem) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      toast(person.name + '的通知图已复制，请单独发送给本人')
      return
    } catch {
      /* Fall back to downloading the same image. */
    }
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(await png)
  link.download = '评审通知-' + id + '-' + person.name + '.png'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
  if (!download) toast('浏览器未允许复制，已下载通知图')
}
const namesOf = (people) => people.map((p) => esc(p.department + ' · ' + personLabel(p))).join('、')
const poolInfo = (groups) =>
  groups
    .map(
      (g) =>
        `<h4>${esc(g.department)}　${g.pool.length} 人中抽取 ${g.count} 人</h4><p>${g.pool.map((p) => esc(personLabel(p))).join('、')}</p>`,
    )
    .join('')
const randomNonce = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) => v.toString(16).padStart(2, '0')).join('')
let preview
function redrawForm(r) {
  if (!r.verified) return toast('记录校验未通过')
  record = r
  modal(
    '重新抽取',
    `<form id="redraw"><h3>${esc(r.snapshot.name)} · 第 ${r.rounds.length + 1} 次补抽</h3>
 <p>请勾选无法参加的专家。其余专家保留，空缺从原部门随机补齐，历次入选专家均不再入池。</p>
 ${r.current.map((p) => `<label class="replacement"><input type="checkbox" name="removed" value="${p.id}">${namesOf([p])} · ${p.method}</label>`).join('')}
 ${field('重新抽取原因（必填）', 'reason', '', 'required maxlength="200" placeholder="请说明无法参加评审的原因"')}
 ${actions('核对补抽范围')}</form>`,
  )
}
function showRecord(r) {
  record = r
  const s = r.snapshot
  const fixed = Array.isArray(s.fixed) ? s.fixed : s.fixed ? [s.fixed] : []
  const pending = !r.finished
  const results = r.results
    ? table(
        ['姓名', '部门', '岗位', '岗级', '产生方式', '命中位置', '通知图'],
        (r.current || r.results).map((p) => [
          '<strong>' + esc(p.name) + '</strong>',
          esc(p.department),
          esc(p.post || '—'),
          esc(p.grade || '—'),
          badge(p.method, p.method === '指定' ? 'orange' : 'blue'),
          p.size ? p.index + ' / ' + p.size : '—',
          r.verified ? button('预览', 'notice', '', 'link', p.id) : '—',
        ]),
      )
    : ''
  modal(
    pending ? '执行随机抽取' : r.reason ? '作废记录' : '抽取结果',
    `
    <div class="result-title"><h2>${esc(s.name)}</h2>${badge(status(r), r.reason ? 'gray' : pending ? 'orange' : 'green')}</div>
    <p>${esc(s.code)}　·　${s.total} 人　·　${esc(s.actor)}　·　${date(s.created)} 发起</p>
    ${schedule(s)}
    ${r.reason ? '<p>作废原因　' + esc(r.reason) + '</p>' : ''}
    ${r.finished ? '<p>' + date(r.finished) + (r.reason ? ' 作废' : ' 完成抽取') + '</p>' : ''}
    ${r.rounds?.length ? `<h3>当前名单 · 已补抽 ${r.rounds.length} 次</h3>` : ''}
    ${results}
    ${
      r.rounds?.length
        ? `<h3>补抽记录</h3>${r.rounds
            .map(
              ({
                snapshot: x,
                results,
                finished,
                commit,
                seed,
                nonce,
              }) => `<details><summary>第 ${x.round} 次补抽 · ${date(finished)} · ${esc(x.actor)}</summary>
    <p>原因　${esc(x.reason)}</p><p>剔除　${namesOf(x.removed)}</p><p>补入　${namesOf(results)}</p>${poolInfo(x.groups)}
    <p>服务器承诺值</p><code>${commit}</code><p>服务器种子</p><code>${seed}</code><p>浏览器随机数</p><code>${nonce}</code></details>`,
            )
            .join('')}
    <h3>首次抽取</h3><p>${namesOf(r.results)}</p>`
        : ''
    }
    ${r.results ? `<div class="notice">${icon('shield-check')}${r.verified ? '承诺值与抽取结果复算一致' : '校验失败，请联系管理员'}。命中位置为本轮排序中的序号 / 本轮剩余人数。 <a href="/verify.html" download>下载离线复核工具</a></div>` : ''}
    ${fixed.length ? '<p>指定专家　' + namesOf(fixed) + '</p>' : ''}
    <details ${pending ? 'open' : ''}><summary>已锁定的候选名单</summary>${poolInfo(s.groups)}${(s.reserves || []).map((g) => `<h4>${esc(g.department)} · 仅供补抽</h4><p>${g.pool.map((p) => esc(personLabel(p))).join('、') || '暂无候选人'}</p>`).join('')}</details>
    <details ${pending ? 'open' : ''}><summary>抽取校验信息</summary>
    <p>服务器承诺值 <button class="link" data-act="copy">复制</button></p><code>${r.commit}</code>
    ${r.finished ? '<p>服务器种子</p><code>' + r.seed + '</code>' : ''}
    ${r.nonce ? '<p>浏览器随机数</p><code>' + r.nonce + '</code>' : ''}
    ${
      r.results
        ? table(
            ['部门', '计数器', '随机值', '命中序号', '抽中专家'],
            r.results
              .filter((p) => p.size)
              .map((p) => [esc(p.department), p.counter, p.word, p.index, esc(p.name)]),
          )
        : ''
    }
    </details>
    ${pending ? '<p>可先复制承诺值留存。执行时浏览器将生成随机数，首次结果永久保留，后续补抽须说明原因。</p>' : ''}
    <div class="actions result-actions">${pending && admin ? button('作废', 'void', '', 'danger') : ''}${button('关闭', 'close', '', 'secondary')}
    ${pending ? (r.uid === S.me.id && canDraw ? button('执行抽取', 'finish', 'shuffle') : '') : button('导出凭证', 'export', 'download', 'secondary')}
    ${r.verified && (admin || r.uid === S.me.id) ? button('重新抽取', 'redraw', '', 'secondary', r.id) : ''}
    ${r.verified ? button('生成通知图', 'notices', 'copy', 'primary', r.id) : ''}</div>`,
    true,
  )
}
function showTargets(query) {
  $('#targets').innerHTML =
    S.targets
      .filter((u) =>
        [u.name, u.username, roles[u.role]].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
      )
      .map((u) => {
        const reason =
          u.id === S.me.id ? '当前用户' : !u.active ? '已停用' : u.locked > Date.now() ? '已冻结' : ''
        return `<button type="button" data-act="switch-user" data-id="${u.id}" ${reason ? 'disabled' : ''}><span><strong>${esc(u.name)}</strong>　${esc(u.username)}</span>${badge(roles[u.role], 'blue')}${reason || icon('chevron-right', 16)}</button>`
      })
      .join('') || '<p>' + (S.targets.length ? '未找到匹配账号' : '请先在用户管理中新增账号') + '</p>'
}
document.addEventListener('input', (e) => {
  if (e.target.id === 'target-search') showTargets(e.target.value)
})
async function handle(btn) {
  const id = Number(btn.dataset.id)
  const act = btn.dataset.act
  if (act !== 'profile' && $('#profile')) $('#profile').hidden = true
  switch (act) {
    case 'menu':
      return $('aside').classList.toggle('open')
    case 'choose-user':
      modal(
        '切换用户',
        '<p>切换后将使用所选账号的权限。业务操作真实生效，抽取日志会标明 root 代操作。</p><input id="target-search" type="search" placeholder="搜索姓名、账号或角色" aria-label="搜索用户"><div id="targets"></div>',
      )
      showTargets('')
      $('#target-search').focus()
      return
    case 'switch-user':
      await api('switch', { id })
      history.replaceState(null, '', '/')
      close()
      if (await refresh()) {
        await route()
        toast(S.acting ? '已切换为 ' + S.me.name + '（' + S.me.username + '）' : '已返回 root')
      }
      return
    case 'profile':
      return ($('#profile').hidden = !$('#profile').hidden)
    case 'eye': {
      const input = btn.previousElementSibling
      input.type = input.type === 'text' ? 'password' : 'text'
      btn.innerHTML = icon(input.type === 'text' ? 'eye' : 'eye-off')
      return
    }
    case 'password':
      return modal(
        '修改密码',
        '<form id="password">' +
          password('原密码', 'old', 'current-password') +
          password('新密码', 'password') +
          password('确认新密码', 'repeat') +
          actions() +
          '</form>',
      )
    case 'logout':
      await api('logout')
      history.replaceState(null, '', '/')
      return login()
    case 'new':
      return go('draw')
    case 'history':
      return go('records')
    case 'close':
      return close()
    case 'rules':
      return modal('抽取规则', rules)
    case 'batch':
      return modal(
        '批量导入评审专家',
        `<form id="batch"><p>从 Excel 复制以下四列，粘贴时不含表头。可在首列附带序号，部门需已建好，岗位和岗级可留空，每次最多 500 人。任一行有误时整批不导入。</p><label>姓名　岗位　岗级　部门<textarea name="rows" rows="9" required placeholder="请在此粘贴表格数据"></textarea></label>${actions('确认导入')}</form>`,
        true,
      )
    case 'edit':
      return edit(id)
    case 'unlock':
      await api('unlock', { id })
      await refresh()
      await renderList()
      return toast('账号已解冻')
    case 'next':
    case 'prev':
      offset += (act === 'next' ? 1 : -1) * (page === 'logs' ? 20 : 12)
      return renderList()
    case 'reset':
      await refresh()
      return route()
    case 'chain': {
      const result = await api('chain')
      return modal(
        '日志链校验',
        result.ok
          ? `<h3>已通过 ${result.count} 条日志校验</h3><p>校验包含旧版保留的历史日志。末条摘要可另行留存比对。</p><code>${result.head}</code>`
          : '校验失败，异常序号 ' + result.id,
      )
    }
    case 'pool':
      return modal(
        '可抽取专家',
        table(
          ['姓名', '岗位', '岗级'],
          availablePool(draft.groups[id].dept).map((p) => [
            esc(p.name),
            esc(p.post || '—'),
            esc(p.grade || '—'),
          ]),
        ),
      )
    case 'add':
      draft.groups.push({ dept: '', count: 1 })
      return renderGroups()
    case 'remove':
      draft.groups.splice(id, 1)
      return renderGroups()
    case 'notices':
      return notices(await api('record', { id }))
    case 'notice':
      return notices(await api('record', { id: record.id }), id)
    case 'copy-notice':
    case 'save-notice':
      return shareNotice(act === 'save-notice')
    case 'redraw':
      return redrawForm(await api('record', { id }))
    case 'record':
      return showRecord(await api('record', { id }))
    case 'copy':
      try {
        await navigator.clipboard.writeText(record.commit)
        toast('已复制承诺值')
      } catch {
        toast('请手动选中并复制承诺值')
      }
      return
    case 'finish': {
      const nonce = randomNonce()
      const result = await api('finish', { id: record.id, nonce })
      await refresh()
      await route()
      showRecord(result)
      return
    }
    case 'void':
      return modal(
        '作废待抽取项目',
        `<form id="void"><p>作废后无法继续抽取，项目编号和操作记录将保留。</p>${field('作废原因', 'reason', '', 'required minlength="4" maxlength="200"')}${actions('确认作废')}</form>`,
      )
    case 'export': {
      const data = await api('export', { id: record.id })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      )
      link.download = '抽取凭证-' + data.snapshot.code + '.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 2000)
      return
    }
  }
}
async function formSubmit(form) {
  const b = Object.fromEntries(new FormData(form))
  switch (form.id) {
    case 'login':
      await api('login', b)
      if (await refresh()) await route()
      break
    case 'password':
      if (b.password !== b.repeat) throw Error('两次输入的新密码不一致')
      await api('password', { old: b.old, password: b.password })
      close()
      if (await refresh()) await route()
      toast('密码已修改')
      break
    case 'edit':
      await api('save', {
        ...b,
        id: Number(form.dataset.id),
        table: page,
        active: b.active === '1',
        dept: Number(b.dept),
      })
      await refresh()
      close()
      await renderList()
      toast('已保存')
      break
    case 'batch': {
      const rows = b.rows
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .map((line) => line.split('\t'))
      const result = await api('batch', { rows })
      await refresh()
      await route()
      toast('已导入 ' + result.count + ' 人')
      break
    }
    case 'search':
      q = b.q.trim()
      filter = b.filter
      offset = 0
      await refresh()
      await renderList()
      break
    case 'redraw': {
      const removed = new FormData(form).getAll('removed').map(Number)
      if (!removed.length || !b.reason.trim()) return toast('请勾选无法参加的专家并填写原因')
      const request = { id: record.id, round: record.rounds.length + 1, removed, reason: b.reason }
      const { snapshot: x, commit } = await api('preview-redraw', request)
      preview = { ...request, commit, created: x.created }
      return modal(
        '核对补抽范围',
        `<form id="execute-redraw"><h3>${esc(x.name)} · 第 ${x.round} 次补抽</h3><p>剔除　${namesOf(x.removed)}</p><p>原因　${esc(x.reason)}</p>${poolInfo(x.groups)}<p>服务器承诺值（可在执行前留存）</p><code>${commit}</code>${actions('确认重新抽取')}</form>`,
        true,
      )
    }
    case 'execute-redraw': {
      const result = await api('redraw', { ...preview, nonce: randomNonce() })
      await refresh()
      await route()
      return showRecord(result)
    }
    case 'draw':
      return review()
    case 'confirm': {
      const result = await api('lock', {
        revision: S.revision,
        name: draft.name,
        code: draft.code,
        planned: Number(draft.planned),
        reviewAt: draft.reviewAt,
        location: draft.location,
        fixed: draft.fixed.map((f) => Number(f.id)),
        groups: draft.groups.map((g) => ({ dept: Number(g.dept), count: Number(g.count) })),
      })
      history.replaceState(null, '', '#records')
      await refresh()
      await route()
      showRecord({ ...result, uid: S.me.id })
      break
    }
    case 'void':
      await api('void', { id: record.id, reason: b.reason })
      await refresh()
      await route()
      toast('已作废')
      break
  }
}
document.addEventListener('input', (e) => {
  const el = e.target
  if (el.form?.id !== 'draw') return
  const name = el.name
  if (name.startsWith('count')) draft.groups[Number(name.slice(5))].count = el.value
  else if (name.startsWith('dept')) draft.groups[Number(name.slice(4))].dept = el.value
  else if (name === 'fixedCount') {
    const n = Number(el.value)
    if (!Number.isInteger(n) || n < 0 || n > Number(el.max)) return
    draft.fixed = Array.from({ length: n }, (_, i) => draft.fixed[i] || { dept: '', id: '' })
  } else if (name.startsWith('fixedDept'))
    draft.fixed[Number(name.slice(9))] = { dept: el.value, id: '' }
  else if (name.startsWith('fixedPerson')) draft.fixed[Number(name.slice(11))].id = el.value
  else draft[name] = el.value
  if (el.tagName === 'SELECT' || name === 'fixedCount') renderGroups()
  else summarize()
})
document.addEventListener('submit', async (e) => {
  e.preventDefault()
  const btn = e.submitter
  if (btn) btn.disabled = true
  try {
    await formSubmit(e.target)
  } catch (err) {
    const msg = e.target.querySelector('.error')
    if (msg && msg.isConnected) msg.textContent = err.message
    else toast(err.message)
  } finally {
    if (btn) btn.disabled = false
  }
})
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]')
  if (!e.target.closest('.account') && $('#profile')) $('#profile').hidden = true
  if (e.target.closest('aside a')) $('aside').classList.remove('open')
  if (!btn || btn.disabled) return
  btn.disabled = true
  try {
    await handle(btn)
  } catch (err) {
    toast(err.message)
  } finally {
    btn.disabled = false
  }
})
dialog.addEventListener('cancel', () => document.body.append($('#toast')))
window.addEventListener('hashchange', async () => {
  if (!S) return
  try {
    if (await refresh()) await route()
  } catch (e) {
    toast(e.message)
  }
})
try {
  if (await refresh()) await route()
} catch (e) {
  if (e.message !== '请登录') {
    login()
    toast('无法连接服务，请检查网络')
  }
}
