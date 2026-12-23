// The built app's own address, app://ourtaikoedit/: a real origin, unlike file://, so that
// modules, workers and WebAssembly work and the page can be told apart from any other.

import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import { Readable } from 'node:stream'
import { CANONICAL_ROOT, MIRROR_ROOT } from '../src/platform/distribution'

export const SCHEME = 'app'
export const ORIGIN = `${SCHEME}://ourtaikoedit`

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
}

/**
 * Nothing from elsewhere runs, and nothing is loaded but OurTaiko's published files (the stage), on
 * either root. Styles are also set on elements (Monaco, React).
 */
export const POLICY = [
  "default-src 'self'",
  // Workers of libraries come from blobs, and load their WebAssembly there.
  "script-src 'self' blob: 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob: data:",
  "font-src 'self' data:",
  `connect-src 'self' blob: data: ${CANONICAL_ROOT} ${MIRROR_ROOT}`,
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

/** Answers with the files of `root` (the web build), whole or the part asked for (audio, movies). */
export async function serve(request: Request, root: string): Promise<Response> {
  const none = new Response(null, { status: 404 })
  const url = new URL(request.url)
  if (url.origin !== ORIGIN && `${url.protocol}//${url.host}` !== ORIGIN) return none
  let path: string
  try {
    path = normalize(join(root, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)))
  } catch {
    return new Response(null, { status: 400 })
  }
  if (!path.startsWith(root + sep)) return none
  const about = await stat(path).catch(() => null)
  if (!about?.isFile()) return none
  const headers = new Headers({
    'Content-Type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
    'Content-Security-Policy': POLICY,
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  })
  let start = 0
  let end = about.size - 1
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') ?? '')
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, about.size - Number(range[2]))
    if (range[1] && range[2]) end = Math.min(end, Number(range[2]))
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${about.size}` } })
    headers.set('Content-Range', `bytes ${start}-${end}/${about.size}`)
  }
  headers.set('Content-Length', String(end - start + 1))
  const body = about.size === 0 ? null : (Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream<Uint8Array>)
  return new Response(body, { status: headers.has('Content-Range') ? 206 : 200, headers })
}
