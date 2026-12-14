"""Build a portable Windows x64 ZIP from a pinned and verified official runtime."""
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile, ZIP_DEFLATED

base = Path(__file__).resolve().parent.parent
version = json.loads((base / 'package.json').read_text())['version']
node = 'v24.24.0'
expected = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
cache = base / '.checks' / 'win-x64.zip'
cache.parent.mkdir(exist_ok=True)
if not cache.exists():
    with urlopen(f'https://nodejs.org/dist/{node}/node-{node}-win-x64.zip', timeout=180) as response:
        cache.write_bytes(response.read())
if hashlib.sha256(cache.read_bytes()).hexdigest() != expected:
    raise ValueError('Windows runtime hash mismatch')
commands = {
    '01 启动平台': 'start', '02 停止平台': 'stop', '03 查看访问地址': 'address',
    '04 一键备份': 'backup', '05 一键迁移': 'migrate', '06 一键恢复': 'restore',
    '07 从旧版升级': 'upgrade', '08 解除旧机停用': 'resume',
    '09 设置登录后自启':'autostart', '10 关闭登录后自启':'disable'
}
output = base / 'dist' / f'PRP-{version}-Win10-x64.zip'
output.parent.mkdir(exist_ok=True)
prefix = f'PRP-{version}/'
with ZipFile(output, 'w', ZIP_DEFLATED, compresslevel=6) as out:
    with ZipFile(cache) as runtime:
        for name in ('node.exe', 'LICENSE'):
            out.writestr(prefix+'runtime/'+name,runtime.read(f'node-{node}-win-x64/{name}'))
    for path in ('package.json','server.js','database.js','draw.js',
                 'scripts/portable.js','scripts/storage.js','scripts/automatic.js',
                 'scripts/verify.js','scripts/backup.js',
                 'public/verify.html','public/index.html','public/style.css','public/app.js',
                 'public/icons.svg','public/art.svg','public/logo.svg','public/LUCIDE-LICENSE.txt'):
        out.write(base/path,prefix+'app/'+path)
    for title, command in commands.items():
        lines = ['@echo off','setlocal DisableDelayedExpansion','chcp 65001 >nul',
                 'cd /d "%~dp0" || exit /b 1',
                 f'"runtime\\node.exe" "app\\scripts\\portable.js" {command} "%~1"',
                 'set "result=%errorlevel%"','pause','exit /b %result%','']
        out.writestr(prefix+title+'.bat','\r\n'.join(lines))
    guide = (base/'deploy'/'windows.txt').read_text()
    out.writestr(prefix+'使用说明.txt',guide.replace('\n','\r\n').encode('utf-8-sig'))
with ZipFile(output) as check:
    assert not check.testzip()
summary = hashlib.sha256(output.read_bytes()).hexdigest()+'  '+output.name
print(summary)
output.with_suffix('.zip.sha256').write_text(summary+'\n')
