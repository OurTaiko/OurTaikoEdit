// Builds Electron's main process and preload script into dist-desktop/. The web app itself is
// `vite build` (dist/).

import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))

/** `format`: a sandboxed preload script cannot be an ES module. */
const script = (entry, format, file, emptyOutDir) =>
  build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    ssr: { noExternal: true, external: ['electron'], target: 'node' },
    build: {
      ssr: `${root}desktop/${entry}`,
      outDir: `${root}dist-desktop`,
      emptyOutDir,
      target: 'node24',
      minify: false,
      rollupOptions: { external: ['electron'], output: { format, entryFileNames: file, codeSplitting: false } },
    },
  })

await script('main.ts', 'es', 'main.js', true)
await script('preload.ts', 'cjs', 'preload.cjs', false)
