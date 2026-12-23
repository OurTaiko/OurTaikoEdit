// The Don and the nameplate from the website's page around the editor, drawn by it (see
// FiguresPlace in ./protocol). They are objects with canvases, which postMessage cannot carry; a
// page of the same origin can hand them over as they are.

import { donFrame } from 'otview'
import { figures } from '@/lane/figures'
import { FIGURES_EVENT, type FiguresPlace } from './protocol'

let offered = false

/** Tells the page where they go, once. Nobody hears it where the editor is on its own, or an older page. */
export function offerFiguresPlace(): void {
  if (offered) return
  offered = true
  const detail: FiguresPlace = {
    frame: donFrame,
    setDon: (don) => figures.setState({ don }),
    setNameplate: (nameplate) => figures.setState({ nameplate }),
  }
  // (Null too when the page around it is of another origin.)
  window.frameElement?.dispatchEvent(new CustomEvent(FIGURES_EVENT, { detail }))
}
