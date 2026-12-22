import { describe, expect, it } from 'vitest'
import { type OldEntry, sortOut } from '@/platform/browser/old-projects'
import { standIn } from '@/platform/browser/workers'

const HOME = '/home/web_user'
const file = (contents: string): OldEntry => ({ timestamp: new Date(0), mode: 0o100666, contents: new TextEncoder().encode(contents) })
const folder: OldEntry = { timestamp: new Date(0), mode: 0o40777 }

describe('projects of the old web version', () => {
  const charts = {
    [`${HOME}/Documents`]: folder,
    [`${HOME}/Documents/夏/ourtaikoedit.json`]: file('{"chart":"夏.tja"}'),
    [`${HOME}/Documents/夏/夏.tja`]: file('TITLE:夏'),
    [`${HOME}/Documents/夏祭り/chartaiko.json`]: file('{"chart":"a.tja"}'),
    [`${HOME}/Online/12/ourtaikoedit.json`]: file('{"chart":"b.tja"}'),
  }
  const list = (projects: unknown) => ({ [`${HOME}/.config/OurTaikoEdit/projects.json`]: file(JSON.stringify(projects)) })

  it('are those of its list, with their files, dates and settings', () => {
    const read = sortOut(
      new Map(
        Object.entries({
          ...charts,
          ...list([{ folder: `${HOME}/Documents/夏`, lastOpened: '2026-12-01T00:00:00Z' }, { folder: `${HOME}/gone`, lastOpened: null }]),
          [`${HOME}/.config/OurTaikoEdit/settings.json`]: file('{"fontSize":15}'),
        }),
      ),
    )
    expect(read.projects).toEqual([{ folder: `own:old${HOME}/Documents/夏`, lastOpened: '2026-12-01T00:00:00Z' }])
    // Not the files of the folder whose name begins the same way.
    expect(read.folders.map(({ name, files }) => [name, files.map(([path, data]) => [path, new TextDecoder().decode(data)])])).toEqual([
      ['夏', [['ourtaikoedit.json', '{"chart":"夏.tja"}'], ['夏.tja', 'TITLE:夏']]],
    ])
    expect(read.settings).toBe('{"fontSize":15}')
  })
  it('are found by their project files when the list is unreadable', () => {
    for (const broken of [{}, { [`${HOME}/.config/OurTaikoEdit/projects.json`]: file('[{') }]) {
      const read = sortOut(new Map(Object.entries({ ...charts, ...broken })))
      expect(read.folders.map((f) => f.name)).toEqual(['夏', '夏祭り'])
      expect(read.settings).toBeNull()
    }
  })
})

describe('workers', () => {
  const page = 'https://net.example.org/edit/app/'
  it('of the page’s own origin start as they are', () => {
    expect(standIn('/assets/a.js', page, true)).toBeNull()
    expect(standIn('blob:https://net.example.org/1', page, true)).toBeNull()
  })
  it('of another are imported', () => {
    expect(standIn('https://cdn.example.org/edit/1/a.js', page, true)).toBe('import "https://cdn.example.org/edit/1/a.js"')
    expect(standIn('https://cdn.example.org/edit/1/a.js', page, false)).toBe('importScripts("https://cdn.example.org/edit/1/a.js")')
  })
})
