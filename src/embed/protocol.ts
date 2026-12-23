// What the editor and the page of net.ourtaiko.org around it say to each other (the site's side:
// OurTaikoNet's web/src/kit/editor-frame.tsx). Messages of postMessage, {source, type, …}, only
// between pages of the same origin. The site and the editor are published apart from each other:
// what is here may be added to, never changed.
//   to the page   ready; opened | open-failed {message}; save {request, tja};
//                 dirty {dirty}; leave
//   from the page open {chart}; save-result {request, saved, message?, line?}
// Beside these, one event on the page's iframe element: FIGURES_EVENT, once, when the
// first chart is opened, on a chart's page and on /edit alike.

import type { Don, Nameplate } from 'otview'

export const FIGURES_EVENT = 'ourtaikoedit:figures'

/**
 * The event's detail: where the page puts its Don and its nameplate, for the play scene and for
 * videos. Each may be given late, changed and taken back (null); they stay the page's, which takes
 * one back before it disposes of it. `frame` is how the Don's picture is laid out.
 */
export type FiguresPlace = {
  frame: { width: number; height: number; pivotX: number; pivotY: number; drawScale: number }
  setDon(don: Don | null): void
  setNameplate(nameplate: Nameplate | null): void
}

export type ToPage =
  | { type: 'ready' }
  | { type: 'opened' }
  | { type: 'open-failed'; message: string }
  | { type: 'save'; request: number; tja: string }
  | { type: 'dirty'; dirty: boolean }
  | { type: 'leave' }

export type HandedChart = { id: string; name: string; tjaName: string; tja: string; audioName: string; audio: ArrayBuffer | null }
export type SaveResult = { saved: boolean; message?: string; line?: number }
export type FromPage = { type: 'open'; chart: HandedChart } | ({ type: 'save-result'; request: number } & SaveResult)

/** A message of the page, read with care: null for anything else. */
export function readMessage(data: unknown): FromPage | null {
  if (typeof data !== 'object' || data === null) return null
  const message = data as Record<string, unknown>
  if (message.source !== 'ourtaiko-net') return null
  if (message.type === 'open' && typeof message.chart === 'object' && message.chart !== null) {
    const chart = message.chart as Record<string, unknown>
    if (chart.id === undefined || typeof chart.tja !== 'string') return null
    const id = String(chart.id)
    return {
      type: 'open',
      chart: {
        id,
        name: String(chart.name || id),
        tjaName: fileName(chart.tjaName, 'chart.tja'),
        tja: chart.tja,
        audioName: String(chart.audioName || 'audio'),
        // (Not instanceof: it may be of the page's own realm.)
        audio: Object.prototype.toString.call(chart.audio) === '[object ArrayBuffer]' ? (chart.audio as ArrayBuffer) : null,
      },
    }
  }
  if (message.type === 'save-result' && typeof message.request === 'number')
    return {
      type: 'save-result',
      request: message.request,
      saved: message.saved === true,
      ...(typeof message.message === 'string' ? { message: message.message } : {}),
      ...(typeof message.line === 'number' ? { line: message.line } : {}),
    }
  return null
}

function fileName(name: unknown, fallback: string): string {
  const last = String(name ?? '')
    .split(/[\\/]/)
    .at(-1)!
    .trim()
  return last === '' || last === '.' || last === '..' ? fallback : last
}

/** Asks the page to store a text, and gives its answer. */
export class Page {
  private next = 1
  private readonly waiting = new Map<number, (result: SaveResult) => void>()
  constructor(private readonly tell: (message: ToPage) => void) {}

  save(tja: string): Promise<SaveResult> {
    const request = this.next++
    return new Promise((resolve) => {
      this.waiting.set(request, resolve)
      this.tell({ type: 'save', request, tja })
    })
  }
  answered(request: number, result: SaveResult): void {
    const resolve = this.waiting.get(request)
    this.waiting.delete(request)
    resolve?.(result)
  }
}
