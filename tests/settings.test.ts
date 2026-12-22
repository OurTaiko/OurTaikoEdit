import { describe, expect, it } from 'vitest'
import { defaults, normalize } from '@/store/settings'

describe('settings', () => {
  it('takes what the old app wrote and leaves the rest at the defaults', () => {
    expect(normalize({ fontSize: 15, hitSoundSet: 3, volume: 0.25, language: 'ja', somethingElse: 1 })).toEqual({ ...defaults, fontSize: 15, hitSoundSet: 3, volume: 0.25, language: 'ja' })
  })
  it('keeps numbers in their range and refuses other types', () => {
    const read = normalize({ fontSize: 400, movieLaneOpacity: -999, volume: '1', wordWrap: 1, division: 17, language: 'fr', hitVolume: Number.NaN })
    expect(read).toEqual({ ...defaults, fontSize: 40, movieLaneOpacity: 0 })
  })
  it('keeps whole numbers whole and a video even', () => {
    const { fontSize, videoWidth, videoHeight } = normalize({ fontSize: 13.6, videoWidth: 1281, videoHeight: 719.5 })
    expect([fontSize, videoWidth, videoHeight]).toEqual([14, 1280, 718])
  })
  it('knows no folder as null', () => {
    expect(normalize({ projectsFolder: '' }).projectsFolder).toBeNull()
    expect(normalize({ projectsFolder: '/charts' }).projectsFolder).toBe('/charts')
  })
})
