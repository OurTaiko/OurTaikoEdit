import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { valueProblem } from '@/app/dialogs/values'
import { hash } from '@/app/drafts'
import { matching } from '@/app/host'
import { editorKey } from '@/app/keys'
import type { EditorActions } from '@/store/types'

const key = (init: Partial<KeyboardEvent>) => ({ metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, key: '', code: '', target: null, ...init }) as KeyboardEvent

/** The action a key calls, with what it gives it. */
function pressed(init: Partial<KeyboardEvent>, inText = false): string | null {
  const calls: string[] = []
  const actions = new Proxy({} as EditorActions, { get: (_, name) => (...args: unknown[]) => void calls.push([String(name), ...args].join(' ')) })
  editorKey(key(init), inText)?.(actions)
  return calls[0] ?? null
}

describe('keys of the editing scene', () => {
  it('play, save, undo and format', () => {
    expect(pressed({ key: 'F5' })).toBe('togglePlay')
    expect(pressed({ key: 'F6' })).toBe('playScene here')
    expect(pressed({ key: 'F6', shiftKey: true })).toBe('playScene start')
    expect(pressed({ key: 's', metaKey: true })).toBe('save')
    expect(pressed({ key: 'S', ctrlKey: true })).toBe('save')
    expect(pressed({ key: 'z', ctrlKey: true })).toBe('undo')
    expect(pressed({ key: 'Z', metaKey: true, shiftKey: true })).toBe('redo')
    // What a Mac makes of Shift+Alt+F.
    expect(pressed({ key: 'Ï', code: 'KeyF', shiftKey: true, altKey: true })).toBe('format')
  })
  it('leave other keys and the undo of a text box alone', () => {
    expect(pressed({ key: 's' })).toBeNull()
    expect(pressed({ key: 'F5', ctrlKey: true })).toBeNull()
    expect(pressed({ key: 'z', metaKey: true }, true)).toBeNull()
    expect(pressed({ key: 's', metaKey: true }, true)).toBe('save')
  })
})

describe('a command’s value', () => {
  it('is what the command takes', () => {
    const good: [string, string[]][] = [
      ['#BPMCHANGE', ['150', '182.5', ' .5 ']],
      ['#SCROLL', ['1', '-0.5', '1+2i', '-i', '2i', '1.5 - i']],
      ['#MEASURE', ['4/4', '3 / 8', '7.5/16']],
      ['#DELAY', ['0', '-1.25']],
      ['#LYRIC', ['anything']],
    ]
    for (const [command, values] of good) for (const value of values) expect(valueProblem(command, value), `${command} ${value}`).toBeNull()
  })
  it('is refused otherwise', () => {
    const bad: [string, string[]][] = [
      ['#BPMCHANGE', ['', '0', '-3', 'fast', '1e999x']],
      ['#SCROLL', ['x', '1+', '1i2']],
      ['#MEASURE', ['4', '4/0', '0/4', '4/4/4']],
      ['#DELAY', ['1s']],
      ['#LYRIC', [' ']],
    ]
    for (const [command, values] of bad) for (const value of values) expect(valueProblem(command, value), `${command} ${value}`).not.toBeNull()
  })
})

it('finds a file as Windows would', () => {
  const names = ['Song.ogg', 'song.ogg', 'sub/Movie.mp4']
  expect(matching(names, 'song.ogg')).toBe('song.ogg')
  expect(matching(names, 'SONG.OGG')).toBe('Song.ogg')
  expect(matching(names, '.\\SUB\\movie.mp4')).toBe('sub/Movie.mp4')
  expect(matching(names, 'other.ogg')).toBeNull()
})

it('tells texts apart', () => {
  expect(hash('a')).toMatch(/^[0-9a-f]{16}$/)
  expect(new Set(['', 'a', 'b', 'ab', 'ba', 'a\n'].map(hash)).size).toBe(6)
})

describe('words', () => {
  type Table = Record<string, { en: string; zh: string; ja: string }>
  const folder = new URL('../src/i18n/', import.meta.url)
  const files = ['strings.json', ...readdirSync(new URL('parts/', folder)).map((name) => `parts/${name}`)]
  const holes = (text: string) => [...new Set(text.match(/\{\w*\}/g) ?? [])].sort().join()
  it.each(files)('%s has every word in three languages, with the same places to fill', (name) => {
    const table = JSON.parse(readFileSync(new URL(name, folder), 'utf8')) as Table
    for (const [word, { en, zh, ja }] of Object.entries(table)) {
      expect(en, word).toBeTruthy()
      if (word.endsWith('One')) continue
      expect(zh, word).toBeTruthy()
      expect(ja, word).toBeTruthy()
      expect([holes(zh), holes(ja)], word).toEqual([holes(en), holes(en)])
    }
  })
  it('no two files say the same key', () => {
    const keys = files.flatMap((name) => Object.keys(JSON.parse(readFileSync(new URL(name, folder), 'utf8')) as Table))
    expect(keys.filter((one, i) => keys.indexOf(one) !== i)).toEqual([])
  })
})
