// What each kind of token looks like: the old app's Tja.xshd. Note colours follow the lane and a
// branch is the timeline's purple.

import { palette } from '@/ui/palette'

type Look = { colour: string; bold?: boolean }

export const LOOKS: Record<string, Look> = {
  comment: { colour: '#8a9a78' },
  headerKey: { colour: '#8fd3d9' },
  headerValue: { colour: '#e2b48c' },
  course: { colour: palette.oni, bold: true },
  block: { colour: palette.oni, bold: true },
  command: { colour: '#e6cf8a' },
  commandArg: { colour: '#b9d39a' },
  branch: { colour: palette.branch, bold: true },
  blank: { colour: '#64574f' },
  don: { colour: '#ff6651' },
  ka: { colour: palette.ka },
  bigDon: { colour: '#ff6651', bold: true },
  bigKa: { colour: palette.ka, bold: true },
  roll: { colour: '#f5c542' },
  balloon: { colour: '#ff9f43' },
  balloonCount: { colour: '#ff9f43' },
  special: { colour: '#c3a6f0' },
  comma: { colour: '#cbbcaf', bold: true },
}
