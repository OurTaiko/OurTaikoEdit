import { createReadStream, existsSync, statSync } from 'node:fs'
import { cp } from 'node:fs/promises'
import { join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const here = fileURLToPath(new URL('.', import.meta.url))
const otview = resolve(here, 'external/OTView')
const tjaparser = resolve(here, 'external/TJAParser-TypeScript/src')

const types: Record<string, string> = { '.png': 'image/png', '.ogg': 'audio/ogg', '.json': 'application/json', '.webp': 'image/webp' }

/** OTView's skin as files under otview/skin/: from the submodule while developing, copied into a build. */
function otviewSkin(): Plugin {
  const skin = join(otview, 'skin')
  let out = ''
  return {
    name: 'ourtaikoedit-otview-skin',
    configResolved(config) {
      out = resolve(config.root, config.build.outDir)
    },
    configureServer(server) {
      server.middlewares.use('/otview/skin', (request, response, next) => {
        const file = normalize(join(skin, decodeURIComponent((request.url ?? '').split('?')[0])))
        if (!file.startsWith(skin + sep) || !existsSync(file) || !statSync(file).isFile()) return next()
        const type = types[file.slice(file.lastIndexOf('.'))]
        if (type) response.setHeader('Content-Type', type)
        response.setHeader('Cache-Control', 'no-cache')
        createReadStream(file).pipe(response)
      })
    },
    async closeBundle() {
      if (existsSync(out)) await cp(skin, join(out, 'otview/skin'), { recursive: true })
    },
  }
}

export default defineConfig({
  // Relative: a build runs from any folder (the CDN's edit/<build id>/, the desktop app's files).
  base: './',
  plugins: [react(), tailwindcss(), otviewSkin()],
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${resolve(here, 'src')}/` },
      { find: /^otview$/, replacement: join(otview, 'src/index.ts') },
      { find: /^otview\/play$/, replacement: join(otview, 'src/play/index.ts') },
      // OTView's imports of the parser come here too: the player and the editor share this one.
      { find: /^tjaparser$/, replacement: join(tjaparser, 'index.ts') },
      { find: /^tjaparser\/(\w+)$/, replacement: join(tjaparser, '$1.ts') },
    ],
    dedupe: ['pixi.js', 'three', 'mediabunny'],
  },
  server: { host: '127.0.0.1', port: 5290, strictPort: true, watch: { ignored: ['**/external/TJAParser/**', '**/reference/out/**', '**/release/**'] } },
  worker: { format: 'es' },
  build: { target: 'es2024', chunkSizeWarningLimit: 4000 },
  test: { include: ['tests/**/*.test.{ts,tsx}'] },
} as Parameters<typeof defineConfig>[0])
