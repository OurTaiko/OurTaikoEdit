// The editor in the website's page (?embed=1, in an iframe of the same origin): the page hands it
// a chart and stores what is saved. It is not one of the person's projects and not on their list;
// its files are here in memory only.

import { matching } from '@/app/host'
import { openChart } from '@/app/open'
import { reason } from '@/app/ask'
import { showScene, useApp } from '@/app/state'
import type { ChartHost } from '@/store/editor'
import { type HandedChart, Page, readMessage, type ToPage } from './protocol'

export const isEmbedded = () => window.parent !== window && new URLSearchParams(location.search).has('embed')

const tell = (message: ToPage) => window.parent.postMessage({ source: 'ourtaikoedit', ...message }, location.origin)
const page = new Page(tell)

/** The last of it is the one that counts: the page may hand over a chart again. */
let opened = 0

async function open(chart: HandedChart): Promise<void> {
  const mine = ++opened
  const { scene } = useApp.getState()
  if (scene.kind === 'editor') scene.chart.close()
  // The song by the name the chart's text gives it.
  const files = new Map<string, Uint8Array>()
  if (chart.audio) files.set(chart.audioName.replace(/\\/g, '/'), new Uint8Array(chart.audio))
  const text = new TextEncoder().encode(chart.tja)
  const host = (unsaved: string | null): ChartHost => ({
    name: chart.name,
    path: chart.tjaName,
    hosted: true,
    readOnly: false,
    unsaved,
    readChart: async () => text,
    async saveChart(tja) {
      const { saved, message, line } = await page.save(tja)
      return saved ? undefined : { ...(message ? { message } : {}), ...(line ? { line } : {}) }
    },
    readFile: async (name) => files.get(matching([...files.keys()], name) ?? '') ?? null,
    writeFile: async (name, data) => void files.set(name, data),
    lastBlock: 0,
    blockChanged() {},
    dirtyChanged: (dirty) => tell({ type: 'dirty', dirty }),
  })
  // The page covers the editor until it is told that the chart is open, and with it a question.
  const { store, letGo, done } = await openChart(`online:${chart.id}`, text, host, () => tell({ type: 'opened' }))
  if (mine !== opened) return done()
  const leave = async () => {
    if (!(await store.do.confirmLeave())) return false
    // Nothing is unsaved any more, whatever the page asks when it is left.
    await letGo()
    if (store.getState().dirty) tell({ type: 'dirty', dirty: false })
    tell({ type: 'leave' })
    return true
  }
  showScene({ kind: 'editor', chart: { store, writeFile: async (name, data) => void files.set(name, data), leave, close: () => void done() } })
}

export function listenToPage(): void {
  addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== location.origin) return
    const message = readMessage(event.data)
    if (message?.type === 'open')
      open(message.chart).then(
        () => tell({ type: 'opened' }),
        (error: unknown) => {
          console.error('The chart could not be opened', error)
          tell({ type: 'open-failed', message: reason(error) })
        },
      )
    else if (message?.type === 'save-result') page.answered(message.request, message)
  })
  tell({ type: 'ready' })
}
