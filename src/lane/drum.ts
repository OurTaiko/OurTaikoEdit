import type { Press } from 'otview'

/** By the key's place on the keyboard, whatever letter the layout has there. */
const KEYS: Readonly<Record<string, Press>> = {
  KeyD: { ka: true, right: false },
  KeyF: { ka: false, right: false },
  KeyJ: { ka: false, right: true },
  KeyK: { ka: true, right: true },
}

export const drumKey = (code: string): Press | null => KEYS[code] ?? null

/** The quarter of the picture's width (0–1 across) that was touched, and its press: ka, don, don, ka. */
export function drumZone(across: number): { zone: number; press: Press } {
  const zone = Math.min(Math.max(Math.floor(across * 4), 0), 3)
  return { zone, press: { ka: zone === 0 || zone === 3, right: zone >= 2 } }
}
