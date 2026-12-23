// Plays net.ourtaiko.org's part (OurTaikoNet's web/src/features/edit, kit/editor-frame.tsx): the
// editor in an iframe, a chart handed to it, and saves stored or refused.

import { FIGURES_EVENT, type FiguresPlace, type FromPage, type ToPage } from '@/embed/protocol'

const $ = <E extends HTMLElement>(id: string) => document.getElementById(id) as E
const log = (text: string) => {
  $('log').textContent += `${text}\n`
  $('log').scrollTop = $('log').scrollHeight
}

let frame: HTMLIFrameElement | null = null
const stored = new Map<string, string>()

function tell(message: FromPage, transfer: Transferable[] = []): void {
  log(`> ${message.type}`)
  frame?.contentWindow?.postMessage({ source: 'ourtaiko-net', ...message }, location.origin, transfer)
}

async function hand(): Promise<void> {
  const name = $<HTMLSelectElement>('chart').value
  const tja = stored.get(name) ?? (await (await fetch(`../tests/fixtures/${name}`)).text())
  const audioName = /^WAVE:(.+)$/m.exec(tja)?.[1].trim() ?? 'audio.ogg'
  const audio = await (await fetch('../tests/fixtures/TEST%20PULSE.ogg')).arrayBuffer()
  tell({ type: 'open', chart: { id: name, name: name.replace('.tja', ''), tjaName: name, tja, audioName, audio } }, [audio])
}

/** In place of the site's Don and nameplate: a box each, to see where they go. */
function stand({ frame: { width, height }, setDon, setNameplate }: FiguresPlace): void {
  log('< a place for the Don and the nameplate')
  const box = (colour: string) => {
    const canvas = document.createElement('canvas')
    const paint = () => {
      const context = canvas.getContext('2d')!
      context.fillStyle = colour
      context.fillRect(0, 0, canvas.width, canvas.height)
      return true
    }
    return { canvas, paint }
  }
  const body = box('#f6504080')
  let running = 'Normal'
  setDon({
    canvas: body.canvas,
    get running() {
      return running
    },
    has: () => true,
    setMotion: (name) => void (running = name),
    setBpm() {},
    draw: body.paint,
    jumped() {},
    resize(across, down, ratio = 1) {
      body.canvas.width = Math.max(1, Math.round(across * ratio))
      body.canvas.height = Math.max(1, Math.round((down * ratio * height) / width))
    },
  })
  const plate = box('#68d0d7c0')
  setNameplate({
    canvas: plate.canvas,
    bounds: [42, 0, 408, 96],
    ready: true,
    resize: (across, down) => void Object.assign(plate.canvas, { width: across, height: down }),
    draw: plate.paint,
  })
}

function load(): void {
  frame?.remove()
  $('cover').hidden = false
  $('cover').textContent = 'Loading…'
  $('dirty').textContent = ''
  frame = document.createElement('iframe')
  frame.title = 'Editor'
  frame.allow = 'clipboard-read; clipboard-write; fullscreen'
  frame.src = `../?${new URLSearchParams({ lang: $<HTMLSelectElement>('lang').value, embed: '1' })}`
  frame.addEventListener(FIGURES_EVENT, (event) => stand((event as CustomEvent<FiguresPlace>).detail))
  $('frame').append(frame)
}

addEventListener('message', (event: MessageEvent<{ source?: string } & ToPage>) => {
  if (event.source !== frame?.contentWindow || event.origin !== location.origin || event.data?.source !== 'ourtaikoedit') return
  const message = event.data
  log(`< ${message.type}${message.type === 'dirty' ? ` ${message.dirty}` : message.type === 'open-failed' ? ` ${message.message}` : ''}`)
  if (message.type === 'ready') void hand()
  else if (message.type === 'opened') $('cover').hidden = true
  else if (message.type === 'open-failed') $('cover').textContent = message.message
  else if (message.type === 'dirty') $('dirty').textContent = message.dirty ? 'unsaved' : ''
  else if (message.type === 'leave') {
    frame?.remove()
    $('cover').hidden = false
    $('cover').textContent = 'Left.'
  } else if (message.type === 'save') {
    const answer = $<HTMLSelectElement>('answer').value
    if (answer === 'yes') stored.set($<HTMLSelectElement>('chart').value, message.tja)
    setTimeout(
      () => tell({ type: 'save-result', request: message.request, saved: answer === 'yes', ...(answer === 'line' ? { message: 'The BPM is not a number.', line: 3 } : {}) }),
      400,
    )
  }
})

$('load').addEventListener('click', load)
load()
