// The timeline on its own, with the real store: ?chart=pulse, or ?chart=big (1500 notes, five
// minutes of sound), else the branches. The text is on the right; `answer(value)` answers a dialog.
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import '@/styles.css'
import { EditorProvider, createEditor, useEditor, type ChartHost } from '@/store/editor'
import { Timeline } from '@/timeline'
import { TipProvider } from '@/ui'
import branches from '../tests/fixtures/BranchTraining.tja?raw'
import pulse from '../tests/fixtures/TestPulse.tja?raw'

const which = new URLSearchParams(location.search).get('chart')

function bigChart(): string {
  const measures = Array.from({ length: 200 }, (_, i) => {
    const sweep =
      i % 5 === 0
        ? [...'1011201120112011'].map((c, k) => `#SCROLL ${1 + k / 10}\n${c}`).join('\n')
        : i % 9 === 8
          ? '5000000830000040'
          : ['1011201120112011', '1022102210221000', '3000400010121C00'][i % 3]
    return `${i % 16 === 0 ? '#GOGOSTART\n' : i % 16 === 4 ? '#GOGOEND\n' : ''}${sweep},`
  })
  return `TITLE:Big\nBPM:160\nOFFSET:0\nWAVE:made.wav\nCOURSE:Oni\nLEVEL:10\n#START\n${measures.join('\n')}\n#END\n`
}

/** Five minutes of beats as a WAV file. */
function madeSong(): Uint8Array {
  const rate = 22050
  const frames = rate * 300
  const bytes = new DataView(new ArrayBuffer(44 + frames * 2))
  const word = (at: number, text: string) => [...text].forEach((c, i) => bytes.setUint8(at + i, c.charCodeAt(0)))
  word(0, 'RIFF')
  bytes.setUint32(4, 36 + frames * 2, true)
  word(8, 'WAVEfmt ')
  bytes.setUint32(16, 16, true)
  bytes.setUint16(20, 1, true)
  bytes.setUint16(22, 1, true)
  bytes.setUint32(24, rate, true)
  bytes.setUint32(28, rate * 2, true)
  bytes.setUint16(32, 2, true)
  bytes.setUint16(34, 16, true)
  word(36, 'data')
  bytes.setUint32(40, frames * 2, true)
  const beat = (rate * 60) / 160
  for (let i = 0; i < frames; i++) bytes.setInt16(44 + i * 2, Math.sin(i * 0.05) * 26000 * Math.exp(-(i % beat) / 1500), true)
  return new Uint8Array(bytes.buffer)
}

const text = which === 'big' ? bigChart() : which === 'pulse' ? pulse : branches
const host: ChartHost = {
  name: 'dev',
  path: 'dev.tja',
  hosted: false,
  readOnly: location.search.includes('readonly'),
  readChart: async () => new TextEncoder().encode(text),
  saveChart: async () => {},
  readFile: async (name) =>
    name === 'made.wav' ? madeSong() : new Uint8Array(await (await fetch(`../tests/fixtures/${encodeURIComponent(name)}`)).arrayBuffer()),
  writeFile: async () => {},
  lastBlock: 0,
  blockChanged: () => {},
  dirtyChanged: () => {},
}

const store = await createEditor(host)
const answer = (value: never) => {
  const { dialog } = store.getState()
  if (dialog) dialog.resolve(value)
}
Object.assign(window, { store, answer })

function State() {
  const shown = useEditor((s) => s.text)
  const message = useEditor((s) => s.message)
  const dialog = useEditor((s) => s.dialog)
  useEffect(() => console.info('message', message), [message])
  return (
    <div className="flex min-h-0 flex-col gap-1 overflow-auto border-l border-line p-2 font-mono text-[10px] leading-3 whitespace-pre select-text">
      <b id="message">{message ?? '-'}</b>
      <b id="dialog">{dialog?.kind ?? '-'}</b>
      <span id="text">{shown.slice(0, 4000)}</span>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <TipProvider>
    <EditorProvider value={store}>
      <div className="grid h-full grid-cols-[minmax(0,1fr)_14rem] grid-rows-[minmax(0,1fr)]">
        <Timeline />
        <State />
      </div>
    </EditorProvider>
  </TipProvider>,
)
