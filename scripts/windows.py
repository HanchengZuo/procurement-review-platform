"""Build a portable Windows x64 EXE from a pinned and verified official runtime."""
import hashlib
import os
import subprocess
import shutil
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
desktop=base/'desktop'
go=shutil.which('go') or str(base/'.checks'/'go'/'bin'/'go')
env=dict(os.environ,GOOS='windows',GOARCH='amd64',CGO_ENABLED='0')
if (base/'.checks'/'go').exists():
    env.update(GOPATH=str(base/'.checks'/'gopath'),GOCACHE=str(base/'.checks'/'gocache'))
def go_output(*args):
    return subprocess.check_output([go,*args],cwd=desktop,env=env,text=True).strip()
rsrc = Path(go_output('env','GOPATH'))/'bin'/('rsrc.exe' if os.name=='nt' else 'rsrc')
if not rsrc.exists():
    subprocess.run([go,'install','github.com/akavel/rsrc@v0.10.2'],cwd=desktop,env={k:v for k,v in env.items() if k not in ['GOOS','GOARCH']},check=True)
subprocess.run([rsrc,'-arch','amd64','-ico','app.ico','-manifest','app.manifest','-o','resources_windows_amd64.syso'],cwd=desktop,check=True)
output = desktop/'bundle.zip'
prefix=''
with ZipFile(output, 'w', ZIP_DEFLATED, compresslevel=6) as out:
    with ZipFile(cache) as runtime:
        for name in ('node.exe', 'LICENSE'):
            out.writestr(prefix+'runtime/'+name,runtime.read(f'node-{node}-win-x64/{name}'))
    for path in ('package.json','server.js','database.js','draw.js',
                 'scripts/portable.js','scripts/storage.js','scripts/automatic.js',
                 'scripts/verify.js','scripts/backup.js','scripts/documents.js','scripts/sheet.js',
                 'public/verify.html','public/index.html','public/style.css','public/app.js',
                 'public/icons.svg','public/art.svg','public/logo.svg','public/LUCIDE-LICENSE.txt'):
        out.write(base/path,prefix+'app/'+path)
    # Package only the locked production dependencies, including PDFKit's font data.
    for module,info in json.loads((base/'package-lock.json').read_text())['packages'].items():
        if not module or info.get('dev'): continue
        if not (base/module/'package.json').exists(): raise RuntimeError('请先执行 npm ci')
        for path in (base/module).rglob('*'):
            if path.is_file() and 'node_modules' not in path.relative_to(base/module).parts:
                out.write(path,'app/'+path.relative_to(base).as_posix())
    out.write(desktop/'app.ico','app.ico')
    out.write(Path(go_output('env','GOROOT'))/'LICENSE','licenses/go.txt')
    modules=go_output('list','-m','-f','{{if not .Main}}{{.Dir}}{{end}}','all').splitlines()
    for dep in modules:
        folder=Path(dep)
        lic=next(folder.glob('LICENSE*'))
        out.write(lic,'licenses/'+folder.name.split('@')[0]+'.txt')
    guide = (base/'deploy'/'windows.txt').read_text()
    out.writestr(prefix+'使用说明.txt',guide.replace('\n','\r\n').encode('utf-8-sig'))
with ZipFile(output) as check:
    assert not check.testzip()
target=base/'dist'/'采购评审专家抽取管理平台.exe'
target.parent.mkdir(exist_ok=True)
subprocess.run([go,'build','-trimpath','-buildvcs=false','-ldflags',f'-s -w -H windowsgui -X main.version={version}','-o',str(target),'.'],cwd=desktop,env=env,check=True)
footer='PRP-WIN64 '+version+' '+hashlib.sha256(target.read_bytes()).hexdigest()
with target.open('ab') as f:
    f.write(footer.ljust(128).encode())
summary=hashlib.sha256(target.read_bytes()).hexdigest()+'  '+target.name
print(summary)
target.with_suffix('.exe.sha256').write_text(summary+'\n')
