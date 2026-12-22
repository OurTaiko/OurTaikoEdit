// The code editor alone, with the real store and language and no player:
//   ?chart=branch|pulse   a fixture        ?lines=6000   a long generated chart
//   ?crlf                 with CRLF        ?readonly
// `store`, `useSettings` and Monaco are on the window.

import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/styles.css'
import { CodeEditor } from '../src/code'
import { loadCode } from '../src/code/load'
import { createEditor, EditorProvider } from '../src/store/editor'
import { useSettings } from '../src/store/settings'
import branch from '../tests/fixtures/BranchTraining.tja?raw'
import pulse from '../tests/fixtures/TestPulse.tja?raw'
import { longChart } from './code-chart'

const query = new URLSearchParams(location.search)
const lines = Number(query.get('lines') ?? 0)
const chart = (lines ? longChart(lines) : query.get('chart') === 'pulse' ? pulse : branch).replace(/\r\n|\n/g, query.has('crlf') ? '\r\n' : '\n')

const store = await createEditor({
  name: 'dev',
  path: 'dev.tja',
  hosted: false,
  readOnly: query.has('readonly'),
  readChart: () => Promise.resolve(new TextEncoder().encode(chart)),
  saveChart: () => Promise.resolve(),
  readFile: () => Promise.resolve(null),
  writeFile: () => Promise.resolve(),
  lastBlock: 0,
  blockChanged() {},
  dirtyChanged() {},
})

function Page() {
  const [shown, setShown] = useState(true)
  return (
    <EditorProvider value={store}>
      <div className="flex h-screen flex-col">
        <div className="flex gap-3 p-1">
          <button onClick={() => store.do.togglePlay()}>play</button>
          <button onClick={() => setShown(!shown)}>mount</button>
        </div>
        <div className="min-h-0 flex-1">{shown && <CodeEditor />}</div>
      </div>
    </EditorProvider>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)

await loadCode()
Object.assign(window, { store, useSettings, monaco: (await import('../src/code/monaco')).monaco })
