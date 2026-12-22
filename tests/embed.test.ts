import { describe, expect, it } from 'vitest'
import { Page, readMessage, type ToPage } from '@/embed/protocol'

const open = (chart: Record<string, unknown>) => readMessage({ source: 'ourtaiko-net', type: 'open', chart })

describe('messages of the website', () => {
  it('reads a chart as the site hands it over', () => {
    const audio = new ArrayBuffer(3)
    const chart = { id: 'abc', name: 'Song', tjaName: 'Song.tja', tja: 'TITLE:Song', audioName: 'song.ogg', audio }
    expect(open(chart)).toEqual({ type: 'open', chart })
  })
  it('fills in what is not there, and takes a name of a file only', () => {
    expect(open({ id: 7, tja: '', tjaName: '../../a.tja' })).toEqual({
      type: 'open',
      chart: { id: '7', name: '7', tjaName: 'a.tja', tja: '', audioName: 'audio', audio: null },
    })
    expect(open({ id: 7, tja: '', tjaName: '..' })).toMatchObject({ chart: { tjaName: 'chart.tja' } })
  })
  it('reads the answer to a save', () => {
    expect(readMessage({ source: 'ourtaiko-net', type: 'save-result', request: 2, saved: true })).toEqual({ type: 'save-result', request: 2, saved: true })
    expect(readMessage({ source: 'ourtaiko-net', type: 'save-result', request: 2, saved: false, message: 'No', line: 4 })).toEqual({
      type: 'save-result',
      request: 2,
      saved: false,
      message: 'No',
      line: 4,
    })
  })
  it('passes over everything else', () => {
    for (const other of [null, 'open', 1, {}, { type: 'open', chart: { id: 1, tja: '' } }, { source: 'ourtaiko-net', type: 'open' }, { source: 'ourtaiko-net', type: 'open', chart: { id: 1 } }, { source: 'ourtaiko-net', type: 'save-result', saved: true }])
      expect(readMessage(other)).toBeNull()
  })
})

describe('saves', () => {
  it('gives every save its own answer', async () => {
    const told: ToPage[] = []
    const page = new Page((message) => told.push(message))
    const first = page.save('a')
    const second = page.save('b')
    expect(told).toEqual([
      { type: 'save', request: 1, tja: 'a' },
      { type: 'save', request: 2, tja: 'b' },
    ])
    page.answered(2, { saved: false, message: 'No' })
    page.answered(1, { saved: true })
    page.answered(9, { saved: true })
    expect(await first).toEqual({ saved: true })
    expect(await second).toEqual({ saved: false, message: 'No' })
  })
})
