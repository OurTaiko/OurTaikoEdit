// The notes' own colours, as in the game, shared by the timeline and its tools. The interface's
// are in src/ui/palette.ts.

import { NoteKind } from 'otview/chart'
import { palette } from '@/ui/palette'

export const colours = {
  don: '#ff4f2e',
  ka: '#43b9df',
  roll: '#f5c21b',
  balloon: '#ff8a1c',
  kadon: '#a05cff',
  mine: '#3c3c44',
  adlib: 'rgb(255 255 255 / 0.27)',
  adlibRim: 'rgb(255 255 255 / 0.63)',
  rim: '#ffffff',
  outline: '#111111',
  gogo: '#ff8a3d',
} as const

export function noteFill(kind: NoteKind): string {
  switch (kind) {
    case NoteKind.Don:
    case NoteKind.BigDon:
      return colours.don
    case NoteKind.Ka:
    case NoteKind.BigKa:
      return colours.ka
    case NoteKind.Roll:
    case NoteKind.BigRoll:
      return colours.roll
    case NoteKind.Balloon:
    case NoteKind.Kusudama:
      return colours.balloon
    case NoteKind.Kadon:
      return colours.kadon
    case NoteKind.Mine:
      return colours.mine
    default:
      return colours.adlib
  }
}

/** Drawn bigger. */
export const drawnBig = (kind: NoteKind) =>
  kind === NoteKind.BigDon || kind === NoteKind.BigKa || kind === NoteKind.BigRoll || kind === NoteKind.Kusudama || kind === NoteKind.Kadon

export function commandColour(name: string): string {
  switch (name) {
    case '#BPMCHANGE':
      return colours.roll
    case '#SCROLL':
      return colours.ka
    case '#DELAY':
      return '#c39bff'
    case '#GOGOSTART':
    case '#GOGOEND':
      return colours.gogo
    default:
      return palette.muted
  }
}
