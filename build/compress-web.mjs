// Puts a Brotli copy (<file>.br) beside each file of a web build that gets smaller by it, for
// build/publish-web.py. index.html is left: OurTaikoNet reads it.
//
//   node build/compress-web.mjs dist

import { readdir, readFile, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants } from 'node:zlib'

const [site] = process.argv.slice(2)
if (!site) throw new Error('Usage: node build/compress-web.mjs <site>')
// Pictures, sounds and WOFF2 fonts are compressed already.
const kinds = new Set(['.js', '.css', '.json', '.svg', '.wasm', '.ttf'])
const compress = promisify(brotliCompress)

let before = 0
let after = 0
for (const entry of await readdir(site, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !kinds.has(extname(entry.name))) continue
  const path = join(entry.parentPath, entry.name)
  const data = await readFile(path)
  const small = await compress(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } })
  if (small.length >= data.length) continue
  await writeFile(`${path}.br`, small)
  before += data.length
  after += small.length
}
console.log(`Brotli: ${before} bytes to ${after}`)
