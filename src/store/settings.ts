// The app's settings (settings.json of the platform's data), as the old app kept them. Out of
// range values fall back to the defaults.

import { create } from 'zustand'
import { platform } from '@/platform'

export const DIVISIONS = [4, 8, 12, 16, 24, 32, 48, 64, 96, 192] as const
export const HIT_SOUND_SETS = 21

export type Settings = {
  language: 'system' | 'en' | 'zh' | 'ja'
  /** Of the chart's messages; `ui` is the interface's. */
  messageLanguage: 'ui' | 'en' | 'zh' | 'ja'
  projectsFolder: string | null
  fontSize: number
  showHints: boolean
  wordWrap: boolean
  division: number
  volume: number
  hitSounds: boolean
  hitVolume: number
  hitSoundSet: number
  /** Milliseconds the sound is later than the system says (−200–500). */
  latencyMs: number
  playLyrics: boolean
  playMovie: boolean
  playPicture: boolean
  playStage: boolean
  /** Percent. */
  movieLaneOpacity: number
  /** How many times as far apart the notes are drawn. */
  spread: number
  videoWidth: number
  videoHeight: number
  videoFps: number
  transcodeFormat: string
  /** Shares of the editing scene, 0–1: the code's width, the lane's height. */
  splitCode: number
  splitLane: number
}

export const defaults: Settings = {
  language: 'system',
  messageLanguage: 'ui',
  projectsFolder: null,
  fontSize: 14,
  showHints: true,
  wordWrap: false,
  division: 16,
  volume: 0.8,
  hitSounds: true,
  hitVolume: 0.8,
  hitSoundSet: 0,
  latencyMs: 0,
  playLyrics: true,
  playMovie: true,
  playPicture: true,
  playStage: true,
  movieLaneOpacity: 40,
  spread: 1,
  videoWidth: 1920,
  videoHeight: 1080,
  videoFps: 60,
  transcodeFormat: 'ogg',
  splitCode: 0.42,
  splitLane: 0.45,
}

const ranges: Partial<Record<keyof Settings, readonly [number, number]>> = {
  fontSize: [8, 40],
  volume: [0, 1],
  hitVolume: [0, 1],
  hitSoundSet: [0, HIT_SOUND_SETS - 1],
  latencyMs: [-200, 500],
  movieLaneOpacity: [0, 100],
  spread: [0.5, 4],
  videoWidth: [64, 7680],
  videoHeight: [64, 7680],
  videoFps: [1, 240],
  splitCode: [0.2, 0.8],
  splitLane: [0.15, 0.85],
}
const choices: Partial<Record<keyof Settings, readonly unknown[]>> = {
  language: ['system', 'en', 'zh', 'ja'],
  messageLanguage: ['ui', 'en', 'zh', 'ja'],
  division: DIVISIONS,
}

/** Kept as whole numbers; video encoders want even sides. */
const whole = new Set<keyof Settings>(['fontSize', 'hitSoundSet', 'latencyMs', 'movieLaneOpacity', 'videoFps'])
const even = new Set<keyof Settings>(['videoWidth', 'videoHeight'])

export function normalize(read: Record<string, unknown>): Settings {
  const out: Record<string, unknown> = { ...defaults }
  for (const key of Object.keys(defaults) as (keyof Settings)[]) {
    const value = read[key]
    const usual = defaults[key]
    if (key === 'projectsFolder') {
      if (typeof value === 'string' && value !== '') out[key] = value
      continue
    }
    if (typeof value !== typeof usual) continue
    const range = ranges[key]
    if (range) {
      const n = value as number
      if (!Number.isFinite(n)) continue
      const kept = whole.has(key) ? Math.round(n) : even.has(key) ? Math.floor(n / 2) * 2 : n
      out[key] = Math.min(Math.max(kept, range[0]), range[1])
    } else if (!choices[key] || choices[key].includes(value)) out[key] = value
  }
  return out as Settings
}

type SettingsStore = Settings & { set(change: Partial<Settings>): void }

let saving: ReturnType<typeof setTimeout> | undefined

function save(): void {
  clearTimeout(saving)
  saving = undefined
  const { set: _set, ...settings } = useSettings.getState()
  platform()
    .writeData('settings.json', JSON.stringify(settings, null, 2))
    .catch((error: unknown) => console.error('The settings could not be saved.', error))
}

export const useSettings = create<SettingsStore>()((set, get) => ({
  ...defaults,
  set(change) {
    set(normalize({ ...get(), ...change }))
    clearTimeout(saving)
    saving = setTimeout(save, 300)
  },
}))

// The page may go before the wait is over.
if (typeof window !== 'undefined') addEventListener('pagehide', () => saving !== undefined && save())

/** Before anything is drawn. */
export async function loadSettings(): Promise<void> {
  try {
    const text = await platform().readData('settings.json')
    if (text) useSettings.setState(normalize(JSON.parse(text) as Record<string, unknown>))
  } catch (error) {
    console.warn('The settings could not be read; the defaults are used.', error)
  }
}
