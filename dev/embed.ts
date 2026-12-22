// Plays net.ourtaiko.org's part (OurTaikoNet's web/src/features/edit, kit/editor-frame.tsx): the
// editor in an iframe, a chart handed to it, and saves stored or refused.

import type { FromPage, ToPage } from '@/embed/protocol'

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

function load(): void {
  frame?.remove()
  $('cover').hidden = false
  $('cover').textContent = 'Loading…'
  $('dirty').textContent = ''
  frame = document.createElement('iframe')
  frame.title = 'Editor'
  frame.allow = 'clipboard-read; clipboard-write; fullscreen'
  frame.src = `../?${new URLSearchParams({ lang: $<HTMLSelectElement>('lang').value, embed: '1' })}`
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
