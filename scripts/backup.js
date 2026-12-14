import { resolve } from 'node:path'
import { snapshot, mirror } from './storage.js'
process.umask(0o077)
const root = resolve(process.env.PRP_HOME || '.')
const file = await snapshot(
  root,
  'manual',
  process.argv[2] ? resolve(process.argv[2]) : undefined,
  process.env.DATA_DIR ? resolve(process.env.DATA_DIR) : undefined,
)
await mirror(root, file)
