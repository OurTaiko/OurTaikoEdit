// The lane on its own, with the real store: ?chart=pulse (else the branches), or ?chart=dressed:
// the pulse with a movie, lyrics and a backdrop of its own, or ?chart=picture: with a background
// picture and no movie. `store`, `laneOf`,
// `settings` and `files` are the console's. The movie is dev/lane-movie.mp4, not kept here; make one:
//   ffmpeg -f lavfi -i testsrc2=s=640x360:r=30:d=12 -pix_fmt yuv420p dev/lane-movie.mp4
// and dev/lane-back.png is any picture.
import { createRoot } from 'react-dom/client'
import '@/styles.css'
import { ExportDialog, LaneView } from '@/lane'
import { laneOf } from '@/lane/lane'
import { PlayScene } from '@/play'
import { EditorProvider, createEditor, useEditor, type ChartHost } from '@/store/editor'
import { useSettings } from '@/store/settings'
import { TipProvider } from '@/ui'
import branches from '../tests/fixtures/BranchTraining.tja?raw'
import pulse from '../tests/fixtures/TestPulse.tja?raw'

const which = new URLSearchParams(location.search).get('chart')
const lrc = '[00:00.50]First line of the song\n[00:03.00]日本語の歌詞です\n[00:06.00]<00:06.00>one <00:06.50>two <00:07.00>three\n[00:09.00]\n'
const ass = `[Script Info]\nPlayResX: 1920\nPlayResY: 1080\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
Style: Default,Arial,60,&H00FFFFFF,&H000000FF,&H00804000,&H80000000,4,2,8,30,30,30\n\n[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:01.00,0:00:05.00,Default,{\\fad(400,400)}At the {\\c&H00FFFF&}top{\\c}\\Nin two rows\nDialogue: 0,0:00:05.00,0:00:09.00,Default,{\\pos(960,700)\\k100}ka{\\kf100}ra{\\kf100}oke\n`
const dressed = pulse.replace('OFFSET:0', 'OFFSET:0\nLYRICS:words.lrc, sub\\over.ass, notes.txt\nBGMOVIE:movie.mp4\nMOVIEOFFSET:1\nBGIMAGE:back.png\nSCENEPRESET:miku')
const pictured = pulse.replace('OFFSET:0', 'OFFSET:0\nBGIMAGE:back.png')
const asked = new URLSearchParams(location.search).get('text')
const text = asked ?? (which === 'dressed' ? dressed : which === 'picture' ? pictured : which === 'pulse' ? pulse : branches)
const files: Record<string, string> = { 'words.lrc': lrc, 'sub/over.ass': ass, 'notes.txt': 'no lyrics' }

const host: ChartHost = {
  name: 'dev',
  path: 'dev.tja',
  hosted: false,
  readOnly: false,
  readChart: async () => new TextEncoder().encode(text),
  saveChart: async () => {},
  readFile: async (name) => {
    if (files[name]) return new TextEncoder().encode(files[name])
    const response = await fetch(name.endsWith('.ogg') ? `/tests/fixtures/${encodeURIComponent(name)}` : `/dev/lane-${name}`)
    const type = response.headers.get('content-type') ?? ''
    return response.ok && !type.includes('html') ? new Uint8Array(await response.arrayBuffer()) : null
  },
  writeFile: async () => {},
  lastBlock: 0,
  blockChanged: () => {},
  dirtyChanged: () => {},
}
const store = await createEditor(host)
Object.assign(window, { store, settings: useSettings, laneOf, files, host })

function Over() {
  const play = useEditor((s) => s.play !== null)
  const exporting = useEditor((s) => s.exporting)
  const message = useEditor((s) => s.message)
  return (
    <>
      {play ? (
        <div className="absolute inset-0 z-30 bg-sunken">
          <PlayScene />
        </div>
      ) : null}
      {exporting ? <ExportDialog /> : null}
      <p id="message" className="h-6 truncate px-3">
        {message}
      </p>
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <TipProvider>
    <EditorProvider value={store}>
      <div className="relative flex h-full flex-col">
        <div className="min-h-0 basis-[45%]">
          <LaneView />
        </div>
        <div className="grow" />
        <Over />
      </div>
    </EditorProvider>
  </TipProvider>,
)
