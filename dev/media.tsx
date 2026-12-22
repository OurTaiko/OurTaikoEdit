import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/styles.css'
import { TranscodeView, type TranscodeRequest } from '../src/media'
import type { PickedFile } from '../src/platform'
import { loadSettings } from '../src/store/settings'
import { Button, TipProvider } from '../src/ui'

/** A tone that swells, as a 16-bit WAV. */
function tone(seconds: number, rate = 44100): Uint8Array {
  const frames = Math.floor(seconds * rate)
  const bytes = new Uint8Array(44 + frames * 2)
  const view = new DataView(bytes.buffer)
  const words: [number, string][] = [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']]
  for (const [at, word] of words) for (let i = 0; i < 4; i++) view.setUint8(at + i, word.charCodeAt(i))
  view.setUint32(4, 36 + frames * 2, true)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(40, frames * 2, true)
  for (let i = 0; i < frames; i++) view.setInt16(44 + i * 2, Math.sin((2 * Math.PI * 440 * i) / rate) * 16383 * Math.abs(Math.sin((i / rate) * 1.3)), true)
  return bytes
}
const file = (name: string, bytes: () => Uint8Array): PickedFile => ({ name, path: null, bytes: async () => bytes() })
const files = [file('tone.wav', () => tone(12)), file('not media.txt', () => new TextEncoder().encode('nothing'))]

function Page() {
  const [request, setRequest] = useState<TranscodeRequest | null>(null)
  const [made, setMade] = useState<string[]>([])
  return (
    <div className="flex gap-2 p-4">
      <Button onClick={() => setRequest({ files })}>To the person</Button>
      <Button onClick={() => setRequest({ files, format: 'ogg', onMade: (name, data) => setMade((all) => [...all, `${name}: ${data.length} (${String.fromCharCode(...data.subarray(0, 4))})`]) })}>
        Handed over
      </Button>
      <Button onClick={() => setRequest({ files: [] })}>Empty</Button>
      <pre id="made">{made.join('\n')}</pre>
      <TranscodeView request={request} onClose={() => setRequest(null)} />
    </div>
  )
}

await loadSettings()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TipProvider>
      <Page />
    </TipProvider>
  </StrictMode>,
)
