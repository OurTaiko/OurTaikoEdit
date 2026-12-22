import type { Ffmpeg } from '../types'

// ffmpeg.wasm's side is only fetched when something is converted.
let loaded: Promise<Ffmpeg> | null = null
const real = () => (loaded ??= import('@/media/ffmpeg-wasm').then(({ wasmFfmpeg }) => wasmFfmpeg()))

export const lazyFfmpeg: Ffmpeg = {
  kind: 'wasm',
  describe: async () => (await real()).describe(),
  prepare: async (onProgress, signal) => (await real()).prepare(onProgress, signal),
  run: async (run) => (await real()).run(run),
}
