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
  departments: ['归口部门管理', 'building-2'],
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
const canManage = (r) => admin || r.uid === S.me.id
const status = (r) =>
  r.signed ? '已归档' : r.sealed ? '已封存' : r.reason ? '已作废' : r.finished ? '已完成' : '待抽取'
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
  const input = dialog.querySelector('input[type=file][name=files]')
  if (input) enableAttachments(input)
  dialog.showModal()
  dialog.scrollTop = 0
}
async function api(path, body = {}) {
  const res = await fetch('/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PRP': '1' },
    body: JSON.stringify({ ...body, view: S?.acting || 0 }),
  })
  if (res.ok && path === 'document') return res.blob()
  if (res.status === 413) throw Error('附件过大，请压缩后上传')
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
      procurement: '',
      supervisor: '',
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
function recordActions(r) {
  if (r.deleted) return button('恢复记录', 'restore-record', '', 'link', r.id)
  const links = [
    button(r.uid === S.me.id && !r.finished ? '继续抽取' : '查看详情', 'record', '', 'link', r.id),
  ]
  if (r.finished && !r.reason) {
    if (canManage(r) && !r.sealed) links.push(button('重新抽取', 'redraw', '', 'link', r.id))
    links.push(button('通知图', 'notices', '', 'link', r.id))
    if (canManage(r)) {
      links.push(button(r.sealed ? '下载确认单' : '生成确认单', 'sheet', '', 'link', r.id))
      if (r.sealed) links.push(button(r.signed ? '补充签字件' : '上传签字件', 'sign', '', 'link', r.id))
    }
  }
  if (page === 'records' && S.deletedRecords)
    links.push(button('删除', 'delete-record', '', 'link remove-record', r.id))
  return `<div class="record-links">${links.join('')}</div>`
}
function recordsTable(rows) {
  return table(
    ['项目名称', '项目编号', '评审人数', '发起人', '发起时间', '状态', '操作'],
    rows.map((r) => [
      `<strong>${esc(r.name)}</strong>` + (r.deleted ? `<p>删除原因　${esc(r.deletionReason)}</p>` : ''),
      esc(r.code),
      r.total + ' 人',
      esc(r.actor.split(' (')[0]) + (r.actor.endsWith('[root 代操作]') ? ' · root 代操作' : ''),
      date(r.created).slice(0, 16),
      r.deleted
        ? badge('已删除', 'gray')
        : badge(
            !r.sealed && r.rounds ? '已补抽 ' + r.rounds + ' 次' : status(r),
            r.reason ? 'gray' : r.finished ? 'green' : 'orange',
          ),
      recordActions(r),
    ]),
    '暂无抽取记录',
  )
}
function confirmVisibility(id, restore) {
  const row = (restore ? S.deletedRecords : S.records).find((r) => r.id === id)
  const label = restore ? '恢复' : '删除'
  modal(
    label + '抽取记录',
    `<form id="visibility"><div><h3>${esc(row.name)}</h3><p>${esc(row.code)}　·　${status(row)}　·　${row.total} 人</p></div>
 ${restore ? '<p>恢复后会重新显示在抽取记录中，保留原来的封存和归档状态。</p>' : `<p>该记录将从工作台和抽取记录中移除。原编号、抽取日志和附件会保留，root 可以从“已删除”中恢复。</p>${field('删除原因', 'reason', '', 'required maxlength="200" placeholder="请说明删除原因，操作将记入抽取日志"')}`}
 <div class="actions">${button('取消', 'close', '', 'secondary')}<button class="${restore ? 'primary' : 'primary remove-submit'}" type="submit">确认${label}</button></div></form>`,
  )
  $('#visibility').changeRequest = { id, code: row.code, version: row.version, restore }
}
function home() {
  const today = day(Date.now())
  const done = S.records.filter((r) => r.finished && !r.reason)
  const stats = [
    ['可抽取专家', S.people.filter(eligible).length, '人', 'users', 'blue', 'people'],
    [
      '启用归口部门',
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
    <section class="banner"><div><h2>评审专家抽取</h2><p>按归口部门随机抽取，支持指定多名评审专家，全程可追溯。</p>
    ${canDraw ? button('发起抽取', 'new', 'plus', 'white') : button('查看抽取记录', 'history', 'history', 'white')}</div><img src="/art.svg" alt=""></section>
    <div class="stats">${stats.map(([name, n, unit, i, c, k]) => `<a class="card stat" href="#${k}"><b class="${c}">${icon(i, 25)}</b><div>${name}<div><strong>${n}</strong> ${unit}</div></div></a>`).join('')}</div>
    ${S.backup ? `<div class="backup-state ${S.backup.failed ? 'warning' : ''}">${icon('database', 16)} ${S.backup.failed ? '自动备份或异地复制异常，请检查服务器 logs/maintenance.log' : S.backup.time ? '最近自动备份　' + date(S.backup.time) : '暂无自动备份'}<span>${[S.backup.daily ? '每日 ' + String(S.backup.hour).padStart(2, '0') + ':00' : '', S.backup.draw ? '抽取后备份' : ''].filter(Boolean).join(' · ') || '自动备份已关闭'} · 本地保留 ${S.backup.days} 天</span></div>` : ''}
    <section class="card"><div class="section-title"><h2>最近抽取记录</h2><a href="#records">查看全部 ${icon('chevron-right', 15)}</a></div>${recordsTable(S.records.slice(0, 6))}</section>`
}
const labels = { people: '评审专家', departments: '归口部门', users: '用户' }
function listPage() {
  const canEdit = admin && labels[page]
  const filters =
    page === 'people'
      ? S.departments.map((d) => [d.id, d.name])
      : page === 'records'
        ? [
            '待抽取',
            '已完成',
            '已封存',
            '已归档',
            '已作废',
            ...(S.deletedRecords ? ['已删除'] : []),
          ].map((x) => [x, x])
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
  <section class="card"><form id="search" class="toolbar"><div class="input-wrap">${icon('search')}<input aria-label="搜索" type="search" maxlength="64" name="q" placeholder="搜索${{ logs: '项目、操作人或评审专家', records: '项目名称、编号或发起人', people: '姓名、部门、岗位或岗级', departments: '归口部门名称', users: '姓名或账号' }[page]}"></div>
  ${filters.length ? `<select aria-label="筛选" name="filter">${options([['', page === 'people' ? '全部归口部门' : '全部状态'], ...filters], '')}</select>` : ''}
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
        esc(r.action) +
          (r.deletionReason ? '<p class="delete-reason">' + esc(r.deletionReason) + '</p>' : ''),
        r.deleted ? badge('已删除', 'gray') : button('查看抽取记录', 'record', '', 'link', r.projectId),
      ]),
    )
  } else {
    const matches = (...values) => values.join(' ').toLowerCase().includes(q.toLowerCase())
    const trash = page === 'records' && filter === '已删除'
    const rows = (trash ? S.deletedRecords || [] : S[page]).filter((r) => {
      if (page === 'records')
        return (trash || !filter || status(r) === filter) && matches(r.name, r.code, r.actor)
      return (
        (!filter || r.dept === Number(filter)) &&
        matches(
          r.name,
          r.unit || '',
          r.dept ? dept(r.dept)?.name : '',
          r.grade || '',
          r.post || '',
          r.username || '',
        )
      )
    })
    total = rows.length
    const part = rows.slice(offset, offset + size)
    const edit = (r) => (admin ? button('编辑', 'edit', '', 'link', r.id) : '')
    if (page === 'records') content = recordsTable(part)
    if (page === 'people')
      content = table(
        ['姓名', '归口部门', '部门', '岗位', '岗级', '抽取状态', admin ? '操作' : ''],
        part.map((r) => [
          '<strong>' + esc(r.name) + '</strong>',
          esc(dept(r.dept).name),
          esc(r.unit || '—'),
          esc(r.post || '—'),
          esc(r.grade || '—'),
          eligible(r) ? badge('可抽取') : badge(r.active ? '归口部门已停用' : '已停用', 'gray'),
          edit(r),
        ]),
      )
    if (page === 'departments')
      content = table(
        ['归口部门名称', '在库人数', '可抽人数', '状态', admin ? '操作' : ''],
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
  if (page === 'people' && !S.departments.length) return toast('请先在归口部门管理中新增归口部门')
  modal(
    (id ? '编辑' : '新增') + labels[page],
    `<form id="edit" data-id="${id}">
  ${field(page === 'departments' ? '归口部门名称' : '姓名', 'name', r.name, 'required maxlength="40"')}
  ${
    page === 'people'
      ? select(
          '归口部门',
          'dept',
          S.departments.map((d) => [d.id, d.name + (d.active ? '' : '（已停用）')]),
          r.dept,
        ) +
        field(
          '部门（所在单位及部门）',
          'unit',
          r.unit,
          'maxlength="120" placeholder="按实际单位填写，显示在确认单上"',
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
  ${page === 'departments' ? '<p>停用后，该归口部门全部专家将暂停参与新抽取。</p>' : ''}
  ${actions()}</form>`,
  )
}
const schedule = (s) => {
  const fields = [
    ['采购方式', s.procurement],
    ['监督人员', s.supervisor],
    ['项目预定人数', s.planned ? s.planned + ' 人' : ''],
    ['评审时间（北京时间）', s.reviewAt?.replace('T', ' ')],
    ['评审地点', s.location],
  ]
  return `<dl class="facts">${fields.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v || '未登记')}</dd></div>`).join('')}</dl>`
}
const procurementField = (v) =>
  field('采购方式', 'procurement', v, 'required maxlength="60" placeholder="如询比采购、公开招标"')
const supervisorField = (v) =>
  field('监督人员', 'supervisor', v, 'required maxlength="40" placeholder="输入确认单签字人姓名"')
function drawPage() {
  $('main').innerHTML =
    title('发起抽取', button('抽取规则', 'rules', 'circle-help', 'link')) +
    `
 <form class="setup" id="draw">
 <div class="draw-steps">
 <section class="card">
 <h2><b>1</b>项目基本信息</h2>
 <div class="grid project-fields">
 ${field('项目名称', 'name', draft.name, 'required maxlength="100" placeholder="请输入采购项目名称"')}
 ${field('项目编号', 'code', draft.code, 'required maxlength="60" placeholder="不可重复使用"')}
 ${procurementField(draft.procurement)}
 ${supervisorField(draft.supervisor)}
 ${field('评审时间（北京时间）', 'reviewAt', draft.reviewAt, 'required min="1000-01-01T00:00" max="9999-12-31T23:59"', 'datetime-local')}
 ${field('项目预定人数', 'planned', draft.planned, 'required min="1" step="1" placeholder="只留痕，不限制实际人数"', 'number')}
 ${field('评审地点', 'location', draft.location, 'required maxlength="160" placeholder="详细地址及会议室，时间和地点将显示在通知图中"')}
 </div></section>
 <section class="card">
 <div class="step-head"><div><h2><b>2</b>指定评审专家</h2><p>无需指定时填 0。已指定专家不再参与随机抽取。</p></div>
 ${field('指定人数', 'fixedCount', 0, 'required min="0" max="' + Math.min(999, S.people.filter(eligible).length) + '"', 'number')}</div>
 <div id="fixed"></div></section>
 <section class="card"><div class="step-head"><h2><b>3</b>分配随机抽取名额</h2>${button('添加归口部门', 'add', 'plus', 'link')}</div>
 <div id="groups"></div></section>
 </div>
 <div class="card quota"><h2>名额汇总</h2><div id="summary"></div>${submit('核对抽取范围', 'arrow-right')}<p>确认锁定后，项目资料及抽取范围将无法修改。</p></div></form>`
  renderGroups()
}
function renderGroups() {
  const d = draft
  const deps = S.departments.filter((dep) => dep.active && pool(dep.id).length)
  const choices = [['', '请选择归口部门'], ...deps.map((dep) => [dep.id, dep.name])]
  const selected = new Set(d.fixed.map((f) => Number(f.id)))
  $('#fixed').innerHTML = d.fixed
    .map(
      (f, i) =>
        `<div class="grid">${select('归口部门 ' + (i + 1), 'fixedDept' + i, choices, f.dept)}${select(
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
        '归口部门',
        'dept' + i,
        choices.filter(
          ([id]) => !id || !d.groups.some((other) => other !== g && Number(other.dept) === id),
        ),
        g.dept,
      )}
    ${field('抽取人数', 'count' + i, g.count, 'required min="1" max="1000"', 'number')}
    <div class="availability">${g.dept ? button('可抽 ' + available.length + ' 人', 'pool', 'users', 'link', i) : '待选择'}</div>
    ${d.groups.length > 1 ? button('移除', 'remove', 'trash-2', 'bare', i) : ''}</div>`
    })
    .join('')
  $('[data-act="add"]').disabled = d.groups.length >= deps.length
  if (!deps.length)
    $('#groups').innerHTML += '<p class="notice">尚无可用专家，请先启用归口部门并添加评审专家。</p>'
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
    `<div class="count-block"><span>实际评审人数</span><div><strong>${assigned()}</strong> 人</div></div>
 <dl><div><dt>指定专家</dt><dd>${draft.fixed.length} 人</dd></div><div><dt>随机抽取</dt><dd>${assigned() - draft.fixed.length} 人</dd></div>
 <div><dt>项目预定人数</dt><dd>${draft.planned ? esc(draft.planned) + ' 人' : '未填写'}</dd></div></dl>
 ${ready ? badge('名额已分配') : badge('待核对名额', 'orange')}`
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
  ${table(['归口部门', '可抽人数', '名额', '候选专家'], rows)}
  <div class="notice">确认后将锁定名单和名额，项目编号不可重复使用。请核对无误后继续。</div>
  ${actions('确认并锁定')}</form>`,
    true,
  )
}
const rules = `<div class="prose"><h3>1　确定抽取范围</h3><p>可指定多名评审专家，系统自动合计人数，其余按归口部门分配，至少随机抽取 1 人。停用专家、停用归口部门和已指定专家不参与随机抽取。</p>
<h3>2　锁定候选名单</h3><p>按专家库内部编号从小到大固定名单。服务器生成 256 位随机种子，先公布与名单绑定的 SHA-256 承诺值。可在执行前复制留存。</p>
<h3>3　执行与复核</h3><p>点击执行时，浏览器再生成 256 位随机数。系统合并双方随机输入，使用 HMAC-SHA256 生成随机值，按归口部门依次等概率抽取，命中后移出候选池。执行后公布双方随机值和每一步的命中位置，可导出凭证离线复算。</p><h3>4　重新抽取</h3><p>发起人或管理员勾选无法参加的专家、填写原因并上传证明附件后，从原归口部门剩余候选人中随机补齐。历次入选者不会再次入选，历史记录全部保留。</p><h3>5　确认与归档</h3><p>核实全体专家能参加后再生成确认单。生成即封存，不可再补抽。请打印签字后上传扫描件或照片。</p></div>`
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
  const header = 185 + titleLines.length * 62 + codes.length * 42
  const greeting = wrap(person.name + '，您好！', 944, 44, true)
  const venue = wrap(s.location || '另行通知', 782, 38, true)
  const panel = header + greeting.length * 60 + 160
  const venueTop = panel + 267
  const panelBottom = venueTop + (venue.length - 1) * 56 + 64
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = panelBottom + 222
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
  function symbol(path, x, y, color, scale = 1.5) {
    c.save()
    c.translate(x, y)
    c.scale(scale, scale)
    c.strokeStyle = color
    c.lineWidth = 1.9
    c.lineJoin = c.lineCap = 'round'
    c.stroke(new Path2D(path))
    c.restore()
  }
  const gradient = c.createLinearGradient(0, 0, 1080, header)
  gradient.addColorStop(0, '#123897')
  gradient.addColorStop(1, '#206ce9')
  box(0, 0, 1080, header, gradient)
  c.strokeStyle = '#ffffff16'
  c.lineWidth = 2
  for (let i = 0; i < 12; i++) {
    c.beginPath()
    c.arc(1130, -148, 230 + i * 18, 0, Math.PI * 2)
    c.stroke()
  }
  symbol('M5 2H15L20 7V22H4V2Z M14 2V8H20 M8 14L11 17L16 12', 64, 44, '#fff', 1.7)
  text('采购评审通知', 122, 65, 36, '#fff', true)
  box(786, 35, 230, 60, '#ffffff20', 30)
  symbol('M5 10H19V21H5Z M8 10V7A4 4 0 0 1 16 7V10 M12 14V17', 809, 50, '#fff', 1.25)
  text('仅限本人查阅', 852, 65, 24, '#fff')
  box(64, 119, 952, 2, '#ffffff38')
  titleLines.forEach((v, i) => text(v, 64, 178 + i * 62, 44, '#fff', true))
  codes.forEach((v, i) => text(v, 64, 174 + titleLines.length * 62 + i * 42, 28, '#dfecff'))
  greeting.forEach((v, i) => text(v, 64, header + 72 + i * 60, 42, ink, true))
  text(
    person.method === '指定' ? '您已被指定为本项目的评审专家。' : '您已被抽中担任本项目的评审专家。',
    64,
    panel - 60,
    35,
    '#314664',
  )
  box(64, panel, 952, panelBottom - panel, '#eff5ff', 26)
  symbol('M3 5H21V21H3Z M3 10H21 M8 3V7 M16 3V7 M8 15L11 18L16 13', 106, panel + 34, blue, 1.8)
  text('评审时间（北京时间）', 178, panel + 55, 28, blue, true)
  text(s.reviewAt?.replace('T', '  ') || '另行通知', 178, panel + 110, 43, ink, true)
  box(106, panel + 165, 868, 2, '#d7e5fb')
  symbol(
    'M20 10C20 15 12 22 12 22S4 15 4 10A8 8 0 1 1 20 10Z M15 10A3 3 0 1 1 9 10A3 3 0 1 1 15 10Z',
    106,
    panel + 190,
    blue,
    1.85,
  )
  text('评审地点', 178, panel + 212, 28, blue, true)
  venue.forEach((v, i) => text(v, 178, venueTop + i * 56, 38, ink, true))
  text('请按时参加评审。如无法出席，请及时联系项目经办人。', 64, panelBottom + 66, 32, ink)
  box(64, panelBottom + 126, 952, 2, '#e6edf7')
  text(site, 64, panelBottom + 172, 26, gray)
  return canvas
}
function notices(r, selected) {
  if (!r.verified) throw Error('抽取结果未通过复核')
  record = r
  const recipients = r.current.map((p, i) => [
    p.id,
    [p.name, r.units?.[i] || p.department, p.post].filter(Boolean).join(' · '),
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
function redrawForm(r) {
  if (r.sealed) return showRecord(r)
  if (!r.verified) return toast('记录校验未通过')
  record = r
  modal(
    '重新抽取',
    `<form id="redraw"><h3>${esc(r.snapshot.name)} · 第 ${r.rounds.length + 1} 次补抽</h3>
 <p>请勾选无法参加的专家。其余专家保留，空缺从原归口部门随机补齐，历次入选专家均不再入池。</p>
 ${r.current.map((p) => `<label class="replacement"><input type="checkbox" name="removed" value="${p.id}">${namesOf([p])} · ${p.method}</label>`).join('')}
 ${field('重新抽取原因（必填）', 'reason', '', 'required maxlength="200" placeholder="请说明无法参加评审的原因"')}
 ${uploadField('补抽证明（必填，如无法参加的聊天截图）')}
 ${actions('核对补抽范围')}</form>`,
  )
}
const uploadField = (label) =>
  `<div class="upload"><label>${label}<input required multiple name="files" type="file" accept="image/jpeg,image/png,image/webp,application/pdf"></label>
  <div class="paste-row"><button class="link" type="button">粘贴截图</button><small>也可在本窗口按 Ctrl + V 或 ⌘ + V</small></div>
  <small>JPG、PNG、WebP 或 PDF，最多 8 份，共 12 MB 以内。</small>
  <div class="attachments" aria-live="polite"></div></div>`
function enableAttachments(input) {
  const group = input.closest('.upload')
  const list = group.querySelector('.attachments')
  const paste = group.querySelector('button')
  const images = ['image/png', 'image/jpeg', 'image/webp']
  let files = [],
    serial = 0
  function render(next) {
    if (next.length > 8 || next.reduce((n, f) => n + f.size, 0) > 12 * 1024 * 1024) {
      toast('每批最多 8 份文件，合计不超过 12 MB')
    } else files = next
    const transfer = new DataTransfer()
    for (const file of files) transfer.items.add(file)
    input.files = transfer.files
    list.replaceChildren()
    files.forEach((file, i) => {
      const row = document.createElement('div')
      row.innerHTML = `<span>${esc(file.name)}</span><button type="button" class="link">移除</button>`
      row.querySelector('button').onclick = () => render(files.filter((_, k) => k !== i))
      list.append(row)
      if (images.includes(file.type) && window.createImageBitmap) {
        const canvas = document.createElement('canvas')
        canvas.width = 100
        canvas.height = 76
        row.prepend(canvas)
        createImageBitmap(file)
          .then((bitmap) => {
            const scale = Math.min(100 / bitmap.width, 76 / bitmap.height)
            const w = bitmap.width * scale,
              h = bitmap.height * scale
            canvas.getContext('2d').drawImage(bitmap, (100 - w) / 2, (76 - h) / 2, w, h)
            bitmap.close()
          })
          .catch(() => canvas.remove())
      }
    })
  }
  input.onchange = () => render([...files, ...input.files])
  function addScreenshots(blobs) {
    if (!dialog.open || !input.isConnected) return
    const shots = blobs
      .filter((b) => images.includes(b.type))
      .map((b) => new File([b], `截图-${++serial}.${b.type.split('/')[1]}`, { type: b.type }))
    if (!shots.length) return toast('未找到截图，请先复制图片，或选择文件上传')
    render([...files, ...shots])
  }
  input.addScreenshots = addScreenshots
  paste.onclick = async () => {
    try {
      const blobs = []
      for (const item of await navigator.clipboard.read()) {
        const type = images.find((t) => item.types.includes(t))
        if (type) blobs.push(await item.getType(type))
      }
      addScreenshots(blobs)
    } catch {
      if (dialog.open && input.isConnected) toast('无法读取剪贴板，请按 Ctrl + V 或 ⌘ + V 粘贴截图')
    }
  }
}
document.addEventListener('paste', (e) => {
  if (!dialog.open) return
  const input = dialog.querySelector('.upload input')
  if (!input?.addScreenshots) return
  const blobs = Array.from(e.clipboardData?.files || [])
  if (!blobs.some((b) => b.type.startsWith('image/'))) return
  e.preventDefault()
  input.addScreenshots(blobs)
})
async function readFiles(form) {
  const files = Array.from(form.elements.files.files)
  if (!files.length || files.length > 8 || files.reduce((n, f) => n + f.size, 0) > 12 * 1024 * 1024)
    throw Error('请上传 1 至 8 份文件，合计不超过 12 MB')
  return Promise.all(
    files.map(
      (f) =>
        new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve({ name: f.name, data: reader.result.split(',')[1] })
          reader.onerror = () => reject(Error('无法读取附件，请重新选择'))
          reader.readAsDataURL(f)
        }),
    ),
  )
}
async function getDocument(r, file) {
  const blob = await api('document', { id: r.id, file: file.id })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download =
    file.kind === 'sheet' ? '评审专家随机抽取结果确认单-' + r.snapshot.code + '.pdf' : file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}
function documentLinks(r, kind, round) {
  return (r.documents || [])
    .filter((f) => f.kind === kind && (round == null || f.round === round))
    .map(
      (f) =>
        `<div class="file-line">${button(esc(f.name), 'document', 'download', 'link', f.id)}<small>${esc(f.actor)}　${date(f.time)}</small></div>`,
    )
    .join('')
}
function sealForm(r) {
  if (!r.verified) return toast('复算未通过，无法生成确认单')
  record = r
  const s = r.snapshot
  modal(
    '生成确认单并封存',
    `<form id="seal">
 <div><h3>${esc(s.name)}</h3><p>${esc(s.code)}　·　共 ${r.current.length} 人　·　补抽 ${r.rounds.length} 次</p></div>
 ${s.procurement ? `<p>采购方式　${esc(s.procurement)}　　监督人员　${esc(s.supervisor)}</p>` : `<p>请补填旧项目的采购方式和监督人员。以下部门取自当前专家库，封存后不再变更。</p><div class="grid">${procurementField('')}${supervisorField('')}</div>`}
 ${table(
   ['最终入选专家', '所在单位及部门', '产生方式'],
   r.current.map((p, i) => [esc(p.name), esc(r.units[i] || '未登记'), origin(r, p)]),
 )}
 <div class="seal-alert"><strong>生成后永久封存，无法再补抽</strong><p>确认单中“能否参加”统一填“是”。请先核实所有专家均可参加，打印并签字后上传签字件。</p></div>
 ${actions('确认封存并下载 PDF')}</form>`,
    true,
  )
}
function origin(r, p) {
  return r.rounds.some((x) => x.results.some((v) => v.id === p.id)) ? '随机补抽' : p.method
}
function archivePanel(r) {
  if (!r.verified) return ''
  const owner = canManage(r)
  if (!r.sealed && !owner) return ''
  return `<section class="archive-panel">
 <div class="step-head"><div><h3>${r.sealed ? (r.signed ? '签字件已归档' : '已封存 · 待上传签字件') : '结果确认与归档'}</h3>
 <p>${r.sealed ? esc(r.sealed.actor) + ' 于 ' + date(r.sealed.time) + ' 封存，不能再补抽。' : '全体专家确认可以参加后再生成确认单，生成后不能补抽。'}</p></div>
 ${owner ? `<div class="archive-actions">${r.sealed ? button('下载确认单', 'document', 'download', 'secondary', r.sealed.id) + button(r.signed ? '补充签字件' : '上传签字件', 'sign', '', 'primary') : button('生成确认单', 'sheet', 'file-check-2', 'primary', r.id)}</div>` : ''}</div>
 ${documentLinks(r, 'signed')}</section>`
}
function timeline(r) {
  if (!r.results) return ''
  return `<section class="history"><h3>抽取过程</h3>
 <article><strong>首次抽取</strong><small>${date(r.finished)}　${esc(r.organizer)}</small>
 ${['指定', '随机']
   .map((method) => {
     const rows = r.results.filter((p) => p.method === method)
     return rows.length ? `<p>${method}　${rows.map((p) => esc(p.name)).join('、')}</p>` : ''
   })
   .join('')}</article>
 ${r.rounds
   .map(
     ({ snapshot: x, results, finished, commit, seed, nonce }) => `<article>
 <strong>第 ${x.round} 次补抽</strong><small>${date(finished)}　${esc(x.actor)}</small>
 <p>原因　${esc(x.reason)}</p>
 <p>剔除　${namesOf(x.removed)}</p>
 <p>补入　${namesOf(results)}</p>
 ${x.evidence ? (canManage(r) ? documentLinks(r, 'evidence', x.round) : `<p>已留存 ${x.evidence.length} 份附件</p>`) : '<p>历史补抽未附证明</p>'}
 <details><summary>补抽范围及校验信息</summary>${poolInfo(x.groups)}<p>服务器承诺值</p><code>${commit}</code><p>服务器种子</p><code>${seed}</code><p>浏览器随机数</p><code>${nonce}</code></details>
 </article>`,
   )
   .join('')}</section>`
}
function showRecord(r) {
  record = r
  const s = r.snapshot
  const fixed = Array.isArray(s.fixed) ? s.fixed : s.fixed ? [s.fixed] : []
  const pending = !r.finished
  const results = r.results
    ? table(
        ['专家姓名', '归口部门', '部门', '岗位 / 岗级', '产生方式', '命中位置', '通知图'],
        (r.current || r.results).map((p, i) => [
          '<strong>' + esc(p.name) + '</strong>',
          esc(p.department),
          esc(r.units?.[i] || '—'),
          esc([p.post, p.grade].filter(Boolean).join(' / ') || '—'),
          badge(origin(r, p), p.method === '指定' ? 'orange' : 'blue'),
          p.size ? p.index + ' / ' + p.size : '—',
          r.verified ? button('预览', 'notice', '', 'link', p.id) : '—',
        ]),
      )
    : ''
  modal(
    pending ? '执行随机抽取' : r.reason ? '作废记录' : '抽取详情',
    `<div class="record-view">
 <div class="project-head"><div class="result-title"><h2>${esc(s.name)}</h2>${badge(status(r), r.reason ? 'gray' : pending ? 'orange' : 'green')}</div>
 <p>${esc(s.code)}　·　${esc(s.actor)}　·　${date(s.created)} 发起</p></div>
 ${schedule({ ...s, ...r.confirmation })}
 ${r.reason ? `<p>${date(r.finished)} 作废　${esc(r.reason)}</p>` : ''}
 ${archivePanel(r)}
 ${
   r.results
     ? `<div class="step-head list-title"><h3>${r.sealed ? '封存' : '当前'}名单 <span>${s.total} 人</span></h3><div class="archive-actions">
 ${r.verified && !r.sealed && canManage(r) ? button('重新抽取', 'redraw', 'shuffle', 'secondary', r.id) : ''}
 ${r.verified ? button('生成通知图', 'notices', 'copy', 'secondary', r.id) : ''}</div></div>
 ${results}${timeline(r)}
 <div class="notice">${icon('shield-check')}${r.verified ? '承诺值与抽取结果复算一致' : '校验失败，请联系管理员'}。命中位置为本轮排序中的序号 / 本轮剩余人数。 <a href="/verify.html" download>下载离线复核工具</a></div>`
     : ''
 }
 <details ${pending ? 'open' : ''}><summary>已锁定的候选名单 · 共抽取 ${s.total} 人</summary>
 ${fixed.length ? '<p>指定专家　' + namesOf(fixed) + '</p>' : ''}${poolInfo(s.groups)}
 ${(s.reserves || []).map((g) => `<h4>${esc(g.department)} · 仅供补抽</h4><p>${g.pool.map((p) => esc(personLabel(p))).join('、') || '暂无候选人'}</p>`).join('')}</details>

    <details ${pending ? 'open' : ''}><summary>抽取校验信息</summary>
    <p>服务器承诺值 <button class="link" data-act="copy">复制</button></p><code>${r.commit}</code>
    ${r.finished ? '<p>服务器种子</p><code>' + r.seed + '</code>' : ''}
    ${r.nonce ? '<p>浏览器随机数</p><code>' + r.nonce + '</code>' : ''}
    ${
      r.results
        ? table(
            ['归口部门', '计数器', '随机值', '命中序号', '抽中专家'],
            r.results
              .filter((p) => p.size)
              .map((p) => [esc(p.department), p.counter, p.word, p.index, esc(p.name)]),
          )
        : ''
    }
    </details>
    ${pending ? '<p>可先复制承诺值留存。执行时浏览器将生成随机数，首次结果永久保留，后续补抽须说明原因并上传证明。</p>' : ''}
    <div class="actions result-actions">${pending && admin ? button('作废', 'void', '', 'danger') : ''}${button('关闭', 'close', '', 'secondary')}
    ${pending ? (r.uid === S.me.id && canDraw ? button('执行抽取', 'finish', 'shuffle') : '') : button('导出凭证', 'export', 'download', 'secondary')}
    </div></div>`,
    true,
  )
  dialog.classList.add('record-dialog')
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
        `<form id="batch"><p>从 Excel 复制以下五列，粘贴时不含表头。可在首列附带序号，归口部门需已建好，岗位和岗级可留空，末列部门可省略，每次最多 500 人。任一行有误时整批不导入。</p><label>姓名　岗位　岗级　归口部门　部门<textarea name="rows" rows="9" required placeholder="请在此粘贴表格数据"></textarea></label>${actions('确认导入')}</form>`,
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
          ['姓名', '部门', '岗位', '岗级'],
          availablePool(draft.groups[id].dept).map((p) => [
            esc(p.name),
            esc(p.unit || '—'),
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
    case 'sheet': {
      const r = await api('record', { id })
      if (r.sealed) return getDocument(r, r.sealed)
      return sealForm(r)
    }
    case 'document':
      return getDocument(
        record,
        record.documents.find((f) => f.id === id),
      )
    case 'delete-record':
    case 'restore-record':
      return confirmVisibility(id, act === 'restore-record')
    case 'sign':
      if (id) record = await api('record', { id })
      if (!record.sealed || !canManage(record)) throw Error('请刷新后核对封存状态')
      return modal(
        '上传签字件',
        `<form id="signed"><h3>${esc(record.snapshot.name)}</h3><p>请确认组织人员和监督人员均已签字。支持扫描件或多张照片，上传后只可追加，不可删除。</p>${uploadField('签字确认单')}${actions('确认上传归档')}</form>`,
      )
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
    case 'seal': {
      const result = await api('seal', {
        id: record.id,
        commit: record.commit,
        round: record.rounds.length,
        confirm: true,
        ...b,
      })
      await refresh()
      await route()
      showRecord(result)
      await getDocument(result, result.sealed)
      return
    }
    case 'visibility': {
      const { restore, ...request } = form.changeRequest
      await api(restore ? 'restore-record' : 'delete-record', { ...request, reason: b.reason })
      close()
      if (await refresh()) {
        offset = 0
        await renderList()
        toast(restore ? '已恢复抽取记录' : '已删除，可在“已删除”中恢复')
      }
      return
    }
    case 'signed': {
      const id = record.id,
        sheet = record.sealed.id
      const files = await readFiles(form)
      if (!dialog.open || !form.isConnected) return
      const result = await api('signed', { id, sheet, files })
      await refresh()
      await route()
      showRecord(result)
      return toast('签字件已归档')
    }
    case 'redraw': {
      const removed = new FormData(form).getAll('removed').map(Number)
      if (!removed.length || !b.reason.trim()) return toast('请勾选无法参加的专家并填写原因')
      const request = {
        id: record.id,
        round: record.rounds.length + 1,
        removed,
        reason: b.reason,
        files: await readFiles(form),
      }
      if (!dialog.open || !form.isConnected) return
      const { snapshot: x, commit } = await api('preview-redraw', request)
      if (!dialog.open || !form.isConnected) return
      modal(
        '核对补抽范围',
        `<form id="execute-redraw"><h3>${esc(x.name)} · 第 ${x.round} 次补抽</h3><p>剔除　${namesOf(x.removed)}</p><p>原因　${esc(x.reason)}</p><p>证明　${request.files.map((f) => esc(f.name)).join('、')}</p>${poolInfo(x.groups)}<p>服务器承诺值（可在执行前留存）</p><code>${commit}</code>${actions('确认重新抽取')}</form>`,
        true,
      )
      $('#execute-redraw').preview = { ...request, commit, created: x.created }
      return
    }
    case 'execute-redraw': {
      const result = await api('redraw', { ...form.preview, nonce: randomNonce() })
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
        procurement: draft.procurement,
        supervisor: draft.supervisor,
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
