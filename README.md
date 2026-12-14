# 采购评审人员抽取管理平台

单机内网应用，使用 Node.js 24 或更高版本、内置 SQLite 和本地静态资源。运行时无需下载 npm 包或连接外网。服务只监听 127.0.0.1，内网访问通过同机 NGINX 反向代理。应用使用独立域名的根路径。

## 本机启动

在项目根目录执行命令。以下两个环境的数据库、登录密码和会话相互独立。

| 用途 | 启动命令 | 地址 | 首次 root 密码文件 |
| --- | --- | --- | --- |
| 正式空库 | `npm start` 或 `node server.js` | http://127.0.0.1:3080 | `data/live/root-initial.txt` |
| 虚构数据演示 | `npm run demo` | http://127.0.0.1:3081 | `data/demo/root-initial.txt` |

首次启动生成随机初始密码，只有运行服务的系统用户可读。正式库首次登录必须修改密码，修改后移除初始文件。演示库为便于试用，免首次改密，修改后同样移除文件。初始密码文件仅在建库时生成，不会随进程重启重置。请妥善保管修改后的密码，另建一位实名管理员备用。演示库含 8 个虚构部门、48 名虚构人员和 7 条示例记录。请勿把演示库用于正式业务。

## 使用流程

1. 管理员进入「部门管理」建部门，再到「评审人员库」新增人员。也可复制 Excel 中连续的工号、姓名、部门、岗位四列，使用「批量导入」。不含表头，岗位可省略，单次最多 500 人。以工号区分同名人员，导入异常时整批回滚。停用部门或人员只影响后续锁定。
2. 在「用户管理」按岗位建立实名账号。三类角色都可查看全公司人员库、部门、抽取记录及导出凭证。管理员可管理基础资料和账号、发起抽取、作废待抽取项目、查看日志。抽取员可发起抽取，无管理和查日志权限。审计员可查日志和复核，不能抽取或修改资料。root 为保留管理员，不能通过用户管理改名、停用或重置密码。
3. 「发起抽取」填写采购项目名称、唯一项目编号和总人数。可指定一人，再给各部门分配随机名额，同一部门合并填写。至少随机抽取一人。例，5 人评审组可指定甲部门 1 人，再从甲、乙两部门各随机抽 2 人，指定人不再入池。
4. 核对范围，确认锁定。锁定前人员库发生变更会要求重新核对。锁定后，候选人员、名额和项目资料均不随人员库调整而变化。建议由现场监督人员先独立留存服务器承诺值，再由发起人点击「执行抽取」。关闭窗口可在「抽取记录」继续。
5. 已完成结果不可重抽或删除。仅管理员可对尚未执行的记录说明原因后作废，原编号继续保留。项目编号由业务部门统一管理，平台不能识别同一业务被另编新号，审计时应核对采购台账。
6. 打开结果，查看名单、产生方式及每轮命中位置，下载 JSON 凭证和离线复核工具。用 Chrome 或 Edge 本地打开 verify.html，选择凭证，填入事前留存的承诺值并复核。凭证含全部候选人的姓名、工号及岗位，限授权人员留存。
7. 「操作日志」支持按操作者、事件及详情查询和校验摘要链。记录登录及失败、冻结解冻、密码变更事件、资料变更前后值、数据读取、页面访问、抽取锁定、执行、作废、查看、导出及日志查询。密码和会话令牌不入日志。未提交的输入、纯本地筛选、复制和离线复核不进入服务端日志。

密码为 10 至 128 位，使用随机盐和 scrypt 保存。连续输错 5 次冻结账号 15 分钟，并清除该账号的在线会话。管理员可提前解冻。每个来源地址每分钟最多尝试登录 60 次。会话有效期 8 小时。重置用户密码后强制下次登录改密。

## 复核原理和边界

PRP-1 使用 UTF-8 和十六进制小写编码。保存原始 JSON 字段顺序。以下是复算步骤。

- 名单快照包含项目、发起人、时间、指定人及各部门按人员内部编号升序排列的候选人。令 H 为 SHA256(JSON.stringify(snapshot))。
- 锁定时服务器生成 32 字节随机种子 seed，并先公布 SHA256(`PRP-1:H:seed`)。冒号是实际分隔符，H 与 seed 替换为十六进制文本。
- 执行时浏览器用 crypto.getRandomValues 生成 32 字节 nonce。每轮以原始 seed 字节为密钥对 `PRP-1:H:nonce:counter` 计算 HMAC-SHA256，取前四字节为大端无符号整数 x。counter 从 0 开始，每取一次递增 1。
- 该部门本轮尚余 n 人，若 x ≥ floor(2³² / n) × n 则丢弃重取，命中从 1 开始的第 x % n + 1 人并移出。部门顺序按锁定时提交的顺序执行。
- 抽取结果、随机输入和日志在同一事务落库。离线工具通过 Web Crypto 独立复算。也可运行 `node scripts/verify.js 凭证.json 事先留存的承诺值`，省略最后一项时仅校验内部一致性。作废凭证只可通过命令行校验快照承诺值。

复核针对名单快照与抽取计算。外层导出元数据、实际操作时间、人员资格和项目立项需结合日志及业务台账核对。数据库触发器阻止应用常规更新或删除已完成结果及日志。日志以 SHA-256 串联，持有主机或数据库完全权限的人仍可能整体改写或回滚数据。请独立保管事前承诺值、抽取凭证、日志摘要和备份，将服务器管理与业务监督职责分开。

## 内网发布

以单台 Linux 服务器、systemd、同机 NGINX 和内网 HTTPS 证书为例。应用使用本机磁盘、单进程写入，不配置多实例共享 SQLite 文件。页面时间按北京时间显示，服务器需校时。

1. 在服务器准备 Node.js 24+、NGINX、内网域名解析及受信任证书。用 `node -v` 和 `command -v node` 核对版本、路径。模板使用 /usr/bin/node，若不同请修改服务文件。
2. 仅部署已提交的源代码。可在项目根目录运行 `git archive --format=tar.gz --prefix=procurement-review-platform/ -o procurement-release.tar.gz HEAD`，将压缩包传入内网服务器。不打包本机数据、密码、Git 元数据、开发依赖或测试证书。
3. 以下首次部署命令以已进入压缩包所在目录为前提。若专用账号已存在，跳过创建命令。

```sh
sudo useradd --system --user-group --home-dir /var/lib/procurement --shell /usr/sbin/nologin procurement
sudo tar --no-same-owner -xzf procurement-release.tar.gz -C /opt
cd /opt/procurement-review-platform
sudo install -m 0644 deploy/procurement.service /etc/systemd/system/procurement.service
sudo systemctl daemon-reload
sudo systemctl enable --now procurement
sudo systemctl status procurement
sudo install -m 0644 deploy/nginx.conf /etc/nginx/conf.d/procurement.conf
```

4. 编辑 /etc/nginx/conf.d/procurement.conf，把示例域名、证书和私钥改为实际值。确认主配置在 http 块内加载该文件，防火墙只向授权内网开放 HTTPS。保留 Host 和覆盖 X-Real-IP 的配置。禁止将项目目录或数据目录作为 NGINX 静态网站根目录。

```sh
sudo nginx -t && sudo systemctl reload nginx
sudo cat /var/lib/procurement/root-initial.txt
```

5. 用实际 HTTPS 域名登录 root，立即更换密码。核对冻结、权限、人员导入、抽取、凭证和日志。建议在独立验收库完成模拟抽取，以免在正式库留下测试项目。故障排查可查看 `sudo journalctl -u procurement -n 100`。

服务模板将 DATA_DIR 设为 /var/lib/procurement，PORT 设为 3080，SECURE_COOKIE=1 只通过 HTTPS 使用 Cookie，TRUST_PROXY=1 仅读取同机反向代理覆盖后的客户端地址。变更端口时同步修改 NGINX。

## 备份与恢复

从项目根目录执行。建议每天和升级前做一次备份，按公司要求将数据库及摘要分开保管。

```sh
# 本机正式库
npm run backup
# Linux 服务，备份到数据目录下的 backups
sudo -u procurement env DATA_DIR=/var/lib/procurement /usr/bin/node scripts/backup.js
```

脚本先核对日志链，使用 SQLite 在线备份，清除备份中的会话并检查数据库完整性，输出 .sqlite 和对应 .json 摘要。恢复前停服务，保留整个原数据目录，核对备份文件 SHA-256 与独立保管的摘要一致。将备份复制到新的空数据目录并命名为 platform.sqlite，确保目录和文件归服务账号所有，权限分别为 0700 和 0600。不要混入旧库的 -wal 或 -shm 文件。重新启动，核对末条备份日志编号及摘要、人员和抽取记录。

## 开发验证

运行 `npm test` 检查后端业务约束。安装开发依赖 `npm ci` 后可用 `npm run test:browser` 在本机 Chrome 验证完整流程，含下载凭证和离线正反例。测试在 data 下创建临时库并自动清理。图标取自 Lucide，许可见 public/LUCIDE-LICENSE.txt，更新图标可运行 `node scripts/assets.js`。网页不引用外部 CDN。
