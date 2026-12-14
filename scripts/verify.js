import { readFileSync } from 'node:fs'
import { verify, commitment } from '../draw.js'
if (!process.argv[2]) {
  console.error('用法：node scripts/verify.js 凭证.json [事先记录的承诺值]')
  process.exit(2)
}
try {
  const data = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  const ok = data.reason
    ? !data.nonce && !data.results && commitment(data.snapshot, data.seed) === data.commit
    : verify(data)
  if (!ok || (process.argv[3] && process.argv[3] !== data.commit)) throw Error('校验不一致')
  console.log(data.snapshot.code, data.reason ? '作废项目承诺值一致' : '承诺值和抽取结果复算一致')
  if (!process.argv[3]) console.log('未提供事先记录的承诺值，仅验证文件内部一致性。')
} catch (e) {
  console.error('校验失败', e.message)
  process.exitCode = 1
}
