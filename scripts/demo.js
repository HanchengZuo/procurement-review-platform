process.env.DATA_DIR = 'data/demo'
process.env.DEMO = '1'
process.env.PORT = process.env.PORT || '3081'
const { one, all, run, audit, transaction, lock, finish } = await import('../database.js')
const { secret } = await import('../draw.js')
if (!one('SELECT id FROM departments LIMIT 1'))
  transaction(() => {
    const user = one("SELECT id FROM users WHERE username='root'")
    const ctx = { user, actor: '系统管理员 (root)', ip: 'local' }
    run('UPDATE users SET mustChange=0 WHERE id=?', user.id)
    const names = [
      '王晨',
      '李晓峰',
      '陈思远',
      '赵静',
      '曾志明',
      '曹雨',
      '蒋一帆',
      '杨舒',
      '何怡',
      '刘宁',
      '胡婧',
      '张瑞',
      '吴昊',
      '周敏',
      '郑子琪',
      '施伟',
      '韩雪',
      '王嘉',
      '章磊',
      '孙阳',
      '沈晨曦',
      '袁浩',
      '高颖',
      '罗姗',
      '田凯',
      '苏青',
      '林澜',
      '邱宇',
      '许露',
      '魏鹏',
      '胡松',
      '顾言',
      '金磊',
      '陆雪',
      '傅俊',
      '陈斌',
      '黄娜',
      '梁安',
      '方欣',
      '杜文',
      '马芳',
      '易博',
      '刘志',
      '闫越',
      '郝文',
      '龚然',
      '赵晖',
      '江南',
    ]
    const deps = [
      '采购管理部',
      '财务管理部',
      '信息技术部',
      '运营管理部',
      '综合管理部',
      '工程管理部',
      '法务合规部',
      '市场经营部',
    ]
    for (const name of deps) run('INSERT INTO departments(name) VALUES(?)', name)
    names.forEach((name, i) =>
      run(
        'INSERT INTO people(code,name,dept,post) VALUES(?,?,?,?)',
        'E' + (1001 + i),
        name,
        (i % 8) + 1,
        ['项目经理', '业务主管', '部门经理', '业务专员'][Math.floor(i / 8) % 4],
      ),
    )
    audit(ctx, '初始化虚构演示数据', { names, deps })
    const projects = [
      '办公场所保洁服务采购',
      '会议室音视频设备采购',
      '网络运维服务采购',
      '办公家具集中采购',
      '员工食堂食材采购',
      '数据中心设备维保服务',
      '年度办公用品集中采购',
    ]
    projects.forEach((name, i) => {
      const created = Date.now() - (projects.length - i) * 3600000
      const groups = [i + 1, i + 2].map((dept, j) => ({
        dept,
        department: deps[dept - 1],
        count: j ? 2 : 1 + (i % 3),
        pool: all('SELECT id,name,code,post FROM people WHERE dept=? ORDER BY id', dept),
      }))
      const id = lock(ctx, {
        version: 'PRP-1',
        code: 'CG-DEMO-00' + (i + 1),
        name,
        total: 3 + (i % 3),
        actor: ctx.actor,
        created,
        fixed: null,
        groups,
      })
      finish(ctx, one('SELECT * FROM records WHERE id=?', id), secret())
    })
  })
if (one('SELECT count(*) n FROM users').n === 1) {
  const { encode } = await import('../database.js')
  for (const [username, name, role] of [
    ['demo_op', '李晓峰', 'operator'],
    ['demo_audit', '赵静', 'auditor'],
    ['demo_admin', '陈思远', 'admin'],
  ]) {
    const password = await encode(secret())
    transaction(() => {
      run(
        'INSERT INTO users(username,name,role,password,mustChange) VALUES(?,?,?,?,1)',
        username,
        name,
        role,
        password,
      )
      audit({ actor: 'system', ip: 'local' }, '新增演示账号', { name, username, role })
    })
  }
}
await import('../server.js')
