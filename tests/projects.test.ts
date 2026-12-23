import JSZip from 'jszip'
import { beforeEach, describe, expect, it } from 'vitest'
import { dropDraft, readDraft } from '@/app/drafts'
import { projectHost } from '@/app/host'
import {
  createProject,
  downloadProject,
  importBundles,
  look,
  looseProjects,
  openFolder,
  parseList,
  parseProject,
  projectsAmong,
  safeName,
  sortFiles,
  track,
  trackedProjects,
  untrack,
} from '@/app/projects'
import { usePlatform, type Folder, type PickedFile, type Platform } from '@/platform'

const encode = (text: string) => new TextEncoder().encode(text)
const decode = (bytes: Uint8Array | null | undefined) => (bytes ? new TextDecoder().decode(bytes) : null)

/** A computer in memory: the parts of a platform that projects use. */
class Memory {
  data = new Map<string, string>()
  folders = new Map<string, Map<string, Uint8Array>>()
  readOnly = new Set<string>()
  saved: { name: string; blob: Blob }[] = []

  folder(id: string): Folder {
    const files = this.folders.get(id)!
    return {
      id,
      name: id.split('/').at(-1)!,
      path: id,
      writable: !this.readOnly.has(id),
      list: async (deep) => [...files.keys()].filter((name) => deep || !name.includes('/')),
      read: async (name) => files.get(name) ?? null,
      write: async (name, data) => {
        if (this.readOnly.has(id)) throw new Error('read only')
        files.set(name, typeof data === 'string' ? encode(data) : data)
      },
    }
  }
  put(id: string, files: Record<string, string>): Folder {
    this.folders.set(id, new Map(Object.entries(files).map(([name, text]) => [name, encode(text)])))
    return this.folder(id)
  }
  platform(): Platform {
    const absent = () => {
      throw new Error('not in this test')
    }
    return {
      kind: 'desktop',
      readData: async (name) => this.data.get(name) ?? null,
      writeData: async (name, text) => void this.data.set(name, text),
      folders: {
        defaultParent: async () => '/home',
        canChooseParent: true,
        chooseParent: absent,
        create: async (name, parent) => {
          if (this.folders.has(`${parent}/${name}`)) throw new Error('It is there already')
          return this.put(`${parent}/${name}`, {})
        },
        canPick: true,
        pick: absent,
        open: async (id) => (this.folders.has(id) ? this.folder(id) : null),
        discard: async (id) => void this.folders.delete(id),
        isOwn: () => false,
      },
      pickFiles: absent,
      readDrop: absent,
      saveFile: async (name, blob) => {
        this.saved.push({ name, blob })
        return true
      },
      onLeave: () => () => {},
      ffmpeg: { kind: 'native', describe: absent, prepare: absent, run: absent },
      prefersMirror: absent,
      openExternal: absent,
    }
  }
}

const picked = (name: string, contents: string | Uint8Array = '', path: string | null = null): PickedFile => ({
  name,
  path,
  bytes: async () => (typeof contents === 'string' ? encode(contents) : contents),
})
const never = async () => {
  throw new Error('nothing to choose')
}

let memory: Memory
beforeEach(() => {
  memory = new Memory()
  usePlatform(memory.platform())
})

describe('the list', () => {
  it('has the last opened first', async () => {
    memory.data.set('projects.json', JSON.stringify([{ folder: '/a' }, { folder: '/b', lastOpened: '2026-01-01T00:00:00Z' }, { folder: '/c', lastOpened: '2026-12-01T00:00:00+09:00' }]))
    expect((await trackedProjects()).map((entry) => entry.folder)).toEqual(['/c', '/b', '/a'])
  })
  it('passes over what is no entry, and refuses what is no list', () => {
    expect(parseList(null)).toEqual([])
    expect(parseList('[1, null, {"folder":"/a","lastOpened":3}]')).toEqual([{ folder: '/a', lastOpened: null }])
    expect(() => parseList('{}')).toThrow()
  })
  it('loses nothing when it is changed several times at once', async () => {
    await Promise.all([track('/a'), track('/b'), track('/a'), track('/c'), untrack('/b')])
    expect((await trackedProjects()).map((entry) => entry.folder)).toEqual(['/a', '/c'])
  })
})

describe('a project’s folder', () => {
  it('is opened by its project file', async () => {
    const folder = memory.put('/x/Song', { 'ourtaikoedit.json': '{"name":"My song","chart":"b.tja","lastBlock":2}', 'a.tja': '', 'b.tja': '' })
    expect((await openFolder(folder, never))!.file).toMatchObject({ name: 'My song', chartType: 'tja', chart: 'b.tja', lastBlock: 2 })
    expect((await trackedProjects())[0].folder).toBe('/x/Song')
  })
  it('of CharTaiko gets the project file of today', async () => {
    await openFolder(memory.put('/x/Song', { 'chartaiko.json': '{"name":"Old","chart":"a.tja"}', 'a.tja': '' }), never)
    expect(JSON.parse(decode(memory.folders.get('/x/Song')!.get('ourtaikoedit.json'))!)).toMatchObject({ name: 'Old', chart: 'a.tja' })
  })
  it('without one is made a project of its chart, asked for when there are several', async () => {
    expect((await openFolder(memory.put('/x/One', { 'a.tja': '', 'song.ogg': '' }), never))!.file).toMatchObject({ name: 'One', chart: 'a.tja' })
    const two = memory.put('/x/Two', { 'a.tja': '', 'B.TJA': '' })
    expect(await openFolder(two, async () => null)).toBeNull()
    expect(memory.folders.get('/x/Two')!.has('ourtaikoedit.json')).toBe(false)
    expect((await openFolder(two, async (charts) => charts[1]))!.file).toMatchObject({ name: 'B', chart: 'B.TJA' })
  })
  it('without a chart is none', async () => {
    await expect(openFolder(memory.put('/x/None', { 'song.ogg': '' }), never)).rejects.toThrow()
  })
  it('that can only be read is opened without writing', async () => {
    memory.readOnly.add('/x/One')
    expect((await openFolder(memory.put('/x/One', { 'a.tja': '' }), never))!.file.chart).toBe('a.tja')
  })
  it('with a broken project file says so', async () => {
    expect(() => parseProject('{}', 'x')).toThrow()
    await expect(openFolder(memory.put('/x/Bad', { 'ourtaikoedit.json': '{', 'a.tja': '' }), never)).rejects.toThrow('ourtaikoedit.json')
  })
})

describe('a new project', () => {
  it('has its chart, project file and a copy of the audio', async () => {
    const { folder, file } = await createProject({ name: 'A/B: song', parent: '/home', chartType: 'tja', audio: picked('dir/a b.ogg', 'sound'), chartText: (audio) => `WAVE:${audio}` })
    const files = memory.folders.get(folder.id)!
    expect(file).toMatchObject({ name: 'A/B: song', chart: `${safeName('A/B: song')}.tja` })
    expect(decode(files.get('a b.ogg'))).toBe('sound')
    expect(decode(files.get(file.chart))).toBe('WAVE:a b.ogg')
    expect(files.has('ourtaikoedit.json')).toBe(true)
  })
  it('leaves nothing behind when it fails', async () => {
    const audio = { ...picked('a.ogg'), bytes: () => Promise.reject(new Error('gone')) }
    await expect(createProject({ name: 'A', parent: '/home', chartType: 'tja', audio, chartText: () => '' })).rejects.toThrow('gone')
    expect(memory.folders.size).toBe(0)
    expect(await trackedProjects()).toEqual([])
  })
  it('has a name every system takes', () => {
    for (const name of ['a/b', 'con?', ' x. ', '..', '']) expect(safeName(name)).toMatch(/^[^<>:"/\\|?*]*[^<>:"/\\|?*. ]$/)
  })
})

describe('files brought in', () => {
  const names = (bundles: { name: string; files: { name: string }[] }[]) => bundles.map((bundle) => [bundle.name, bundle.files.map((file) => file.name)])

  it('are parted into projects', () => {
    const files = ['pack/one/ourtaikoedit.json', 'pack/one/a.tja', 'pack/one/sub/x.ogg', 'pack/two/b.tja', 'pack/two/old/c.tja', 'pack/readme.txt'].map((name) => picked(name))
    expect(names(projectsAmong(files, 'zip'))).toEqual([
      ['one', ['ourtaikoedit.json', 'a.tja', 'sub/x.ogg']],
      ['two', ['b.tja', 'old/c.tja']],
    ])
    expect(names(projectsAmong([picked('a.tja'), picked('song.ogg')], 'zip'))).toEqual([['zip', ['a.tja', 'song.ogg']]])
  })
  it('loose, go with the chart that names them', async () => {
    expect(names(await looseProjects([picked('a.tja'), picked('any.ogg')]))).toEqual([['a', ['a.tja', 'any.ogg']]])
    expect(names(await looseProjects([picked('a.tja', 'WAVE:A.ogg'), picked('b.tja', 'WAVE:b.ogg'), picked('a.ogg'), picked('b.ogg')]))).toEqual([
      ['a', ['a.tja', 'a.ogg']],
      ['b', ['b.tja', 'b.ogg']],
    ])
  })
  it('on the computer are opened where they are', async () => {
    const { inPlace, bundles } = await sortFiles([picked('a.tja', '', '/charts/Song/a.tja'), picked('a.ogg', '', '/charts/Song/a.ogg')])
    expect(inPlace).toEqual([{ folder: '/charts/Song', chart: 'a.tja' }])
    expect(bundles).toEqual([])
  })
  it('without a chart may start a new project', async () => {
    const { audio, picture } = await sortFiles([picked('song.OGG'), picked('chart.png')])
    expect([audio?.name, picture?.name]).toEqual(['song.OGG', 'chart.png'])
  })
  it('zipped, come back as they went', async () => {
    const project = await createProject({ name: '夏祭り', parent: '/home', chartType: 'tja', audio: picked('曲.ogg', 'sound'), chartText: () => 'TITLE:夏祭り' })
    expect(await downloadProject(project.folder, project.file.name)).toBe(true)
    const [{ name, blob }] = memory.saved
    expect(name).toBe('夏祭り.zip')
    const { bundles } = await sortFiles([picked(name, new Uint8Array(await blob.arrayBuffer()))])
    const [again] = await importBundles(bundles, never)
    // The first name is taken.
    expect(again.folder.name).toBe('夏祭り (2)')
    expect(again.file).toEqual(project.file)
    expect(decode(memory.folders.get(again.folder.id)!.get('曲.ogg'))).toBe('sound')
  })
  it('zipped on a Japanese Windows keep their names', async () => {
    // "夏.tja" in Shift-JIS, not said to be: JSZip is given the raw bytes as its names.
    const zip = new JSZip().file('x.tja', 'TITLE:x')
    const bytes = await zip.generateAsync({ type: 'uint8array', encodeFileName: () => String.fromCharCode(0x89, 0xc4) + '.tja' })
    const { bundles } = await sortFiles([picked('pack.zip', bytes)])
    expect(names(bundles)).toEqual([['pack', ['夏.tja']]])
  })
  it('that are no zip or hold no chart are refused', async () => {
    await expect(sortFiles([picked('a.zip', 'no zip')])).rejects.toThrow('a.zip')
    await expect(sortFiles([picked('b.zip', await new JSZip().file('a.txt', '').generateAsync({ type: 'uint8array' }))])).rejects.toThrow('b.zip')
  })
  it('with a choice called off write nothing', async () => {
    const { bundles } = await sortFiles([picked('pack/a.tja'), picked('pack/b.tja')])
    expect(await importBundles(bundles, async () => null)).toEqual([])
    expect(memory.folders.size).toBe(0)
  })
})

describe('a row of the list', () => {
  it('says what the chart holds', async () => {
    memory.put('/x/Song', { 'ourtaikoedit.json': '{"name":"Song","chart":"a.tja"}', 'a.tja': 'TITLE:Title\nCOURSE:Oni\nLEVEL:8\n#START\n1,\n#END\n' })
    const card = await look({ folder: '/x/Song', lastOpened: null })
    expect(card).toMatchObject({ problem: null, locked: false, seen: { name: 'Song', title: 'Title', chart: 'a.tja', blocks: [{ course: 'Oni' }] } })
  })
  it('says what is wrong', async () => {
    expect((await look({ folder: '/gone', lastOpened: null })).problem).toBeTruthy()
    memory.put('/x/Song', { 'ourtaikoedit.json': '{"name":"Song","chart":"a.tja"}' })
    expect(await look({ folder: '/x/Song', lastOpened: null })).toMatchObject({ seen: { name: 'Song' }, problem: expect.stringContaining('a.tja') as string })
  })
})

describe('the editor’s side of a project', () => {
  it('saves, keeps the difficulty it was left at, and finds files by any case', async () => {
    const folder = memory.put('/x/Song', { 'ourtaikoedit.json': '{"name":"Song","chart":"a.tja"}', 'a.tja': 'old', 'Song.OGG': 'sound' })
    const host = projectHost((await openFolder(folder, never))!, null, null)
    expect(decode(await host.readFile('song.ogg'))).toBe('sound')
    expect(await host.readFile('none.ogg')).toBeNull()
    host.blockChanged(3)
    expect(await host.saveChart('new')).toBeUndefined()
    const files = memory.folders.get('/x/Song')!
    expect(decode(files.get('a.tja'))).toBe('new')
    expect(JSON.parse(decode(files.get('ourtaikoedit.json'))!)).toMatchObject({ lastBlock: 3 })
  })
})

it('a draft is read back only for the chart it is of', async () => {
  expect(await readDraft('/x')).toBeNull()
  await dropDraft('/x')
  const [name] = memory.data.keys()
  memory.data.set(name, JSON.stringify({ of: '/x', text: 'unsaved', time: '2026-12-22T00:00:00Z', from: '' }))
  expect((await readDraft('/x'))?.text).toBe('unsaved')
  memory.data.set(name, JSON.stringify({ of: '/other', text: 'unsaved', time: '', from: '' }))
  expect(await readDraft('/x')).toBeNull()
  memory.data.set(name, '{')
  expect(await readDraft('/x')).toBeNull()
})
