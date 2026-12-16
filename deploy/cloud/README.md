# 云端部署

生产代码以 GitHub 的 main 分支为准。服务器在 /root/procurement-review-platform 检出代码。仅本服务通过 systemd 只读挂载到 /srv/cgps，使用独立的 /opt/cgps-node/bin/node 和动态非特权账号。主机原有 NGINX stream 在 443 处理 SNI，普通网站转发到支持 PROXY 协议的 127.0.0.1:4443。应用仅监听 127.0.0.1:8088。

业务数据在 /var/lib/cgps/data/live，首次登录 root 后初始密码文件自动移除。自动备份在 /var/lib/cgps/backups，运维记录在 /var/lib/cgps/logs。不要将这些文件或证书提交到仓库。备份如需异地保存，请按公司要求另行配置。

## 发布更新

先提交、测试并推送 main。服务器只从 GitHub 快进更新，不在生产目录直接改代码。以下命令用于代码更新，若涉及数据库变更请在部署前另做快照。仓库更新不自动触发上线。

```sh
cd /root/procurement-review-platform
git pull --ff-only origin main &&
PATH=/opt/cgps-node/bin:$PATH npm ci --omit=dev --ignore-scripts &&
systemctl restart cgps &&
curl --retry 5 --retry-all-errors --retry-delay 2 -fsS https://cgps.ywddzx.com/ -o /dev/null
```

仅在配置有更新时，检查并安装 cgps.service 到 /etc/systemd/system/，执行 systemctl daemon-reload 后再重启。站点配置在 /etc/nginx/sites-available/cgps，变动前保留原文件，先 nginx -t 再重载。证书使用 Certbot webroot /var/www/cgps-acme 和现有的续期计划及 NGINX 重载钩子。

生成 PDF 需要系统字体，生产机使用 fonts-wqy-zenhei。可通过 PRP_PDF_FONT 和 PRP_PDF_FACE 配置其他字体及字集。附件以 JSON 编码上传，本站 NGINX 请求上限 17 MB，应用限制文件原始总大小为 12 MB。生产代码和依赖目录须对 cgps 服务只读可访问。
