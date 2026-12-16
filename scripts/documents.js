import { hash } from '../draw.js'

// Keep the original bytes. Files have no public URL and are served only as downloads.
const maxBytes = 12 * 1024 * 1024
function detect(bytes) {
  const hex = bytes.subarray(0, 12).toString('hex')
  if (bytes.length < 32) return
  if (
    hex.startsWith('89504e470d0a1a0a') &&
    bytes.toString('latin1', 12, 16) === 'IHDR' &&
    bytes.subarray(-8, -4).toString('ascii') === 'IEND'
  )
    return 'image/png'
  if (hex.startsWith('ffd8ff') && bytes.lastIndexOf(Buffer.from([255, 217])) > 0) return 'image/jpeg'
  if (hex.startsWith('255044462d') && bytes.subarray(-2048).includes(Buffer.from('%%EOF')))
    return 'application/pdf'
  if (
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.toString('latin1', 8, 12) === 'WEBP' &&
    bytes.readUInt32LE(4) === bytes.length - 8
  )
    return 'image/webp'
}

export function uploads(files, fail) {
  if (!Array.isArray(files) || !files.length || files.length > 8) fail('请上传 1 至 8 份附件')
  let size = 0
  return files.map((file) => {
    if (
      typeof file?.data !== 'string' ||
      typeof file.name !== 'string' ||
      !file.name.trim() ||
      file.name.length > 240 ||
      /[\x00-\x1f/\\]/.test(file.name)
    )
      fail('附件信息无效')
    const content = Buffer.from(file.data, 'base64')
    size += content.length
    if (size > maxBytes) fail('每批附件合计不能超过 12 MB')
    const mime = detect(content)
    if (!mime || content.toString('base64') !== file.data)
      fail('请上传有效的 PNG、JPEG、WebP 图片或 PDF')
    const suffix = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/webp': 'webp',
      'application/pdf': 'pdf',
    }[mime]
    const name = file.name.replace(/\.[^.]*$/, '') + '.' + suffix
    return { content, mime, name, sha: hash(content) }
  })
}

// Link the immutable audit event to the archived bytes when inspecting or restoring backups.
export function verifyDocuments(db, events) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='documents'").get()) {
    if (events.size) throw Error('附件表缺失')
    return
  }
  for (const file of db.prepare('SELECT * FROM documents ORDER BY id').iterate()) {
    const ref = events.get(file.id)
    if (
      !ref ||
      ref.pid !== file.pid ||
      ref.kind !== file.kind ||
      ref.round !== file.round ||
      ref.sha !== file.sha ||
      hash(file.content) !== file.sha ||
      ref.actor !== file.actor ||
      ref.name !== file.name ||
      ref.time !== file.time ||
      ref.mime !== file.mime
    )
      throw Error('归档文件校验失败，编号 ' + file.id)
    events.delete(file.id)
  }
  if (events.size) throw Error('归档文件缺失')
}
