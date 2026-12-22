import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { extensionsOf } from '@/platform/desktop'
import { DataFolder, takeOver } from '../desktop/data'
import { Folders, inside, listFiles } from '../desktop/folders'
import { ORIGIN, POLICY, serve } from '../desktop/scheme'
import { languageOf, sayIn } from '../desktop/words'

let root: string
beforeEach(async () => void (root = await realpath(await mkdtemp(join(tmpdir(), 'ourtaikoedit-test-')))))
afterEach(() => rm(root, { recursive: true, force: true }))

const json = async (path: string) => JSON.parse(await readFile(path, 'utf8')) as unknown

/** `asked` collects the folders the person was asked about. */
async function folders(answer = false) {
  const asked: string[] = []
  const data = new DataFolder(join(root, 'data'))
  const made = new Folders(data, join(root, 'Documents/OurTaikoEdit'), async (path) => {
    asked.push(path)
    return answer
  })
  await made.load()
  return { data, folders: made, asked }
}

test("the page's settings are put into the old app's, which keeps the rest", async () => {
  const data = new DataFolder(root)
  await writeFile(join(root, 'settings.json'), '\ufeff{"language":"ja","transcodeFolder":"/x","window":{"width":1200}}')
  await data.write('settings.json', '{"language":"en","noteSpeed":2}')
  expect(await json(join(root, 'settings.json'))).toEqual({ language: 'en', noteSpeed: 2, transcodeFolder: '/x', window: { width: 1200 } })
  await writeFile(join(root, 'settings.json'), '{ broken')
  await data.write('settings.json', '{"language":"zh"}')
  expect(await json(join(root, 'settings.json'))).toEqual({ language: 'zh' })
})

test('data files are written whole, one after another, and only as plain names', async () => {
  const data = new DataFolder(root)
  await Promise.all(Array.from({ length: 30 }, (_, i) => data.write('draft-ab12.json', String(i))))
  expect(await data.read('draft-ab12.json')).toBe('29')
  void data.write('projects.json', '[1]')
  await data.settled()
  expect((await readdir(root)).sort()).toEqual(['draft-ab12.json', 'projects.json'])
  await data.write('draft-ab12.json', '')
  expect(await data.read('draft-ab12.json')).toBeNull()
  for (const name of ['../x.json', 'a/b.json', 'x.txt', '.json', 'folders.json', 'window.json']) expect(() => data.read(name), name).toThrow()
})

test("CharTaiko's files are taken over once, and never over newer ones", async () => {
  const old = join(root, 'CharTaiko')
  const now = join(root, 'OurTaikoEdit')
  await mkdir(join(old, 'stage'), { recursive: true })
  await writeFile(join(old, 'projects.json'), '[]')
  await takeOver(old, now)
  expect((await readdir(now)).sort()).toEqual(['projects.json', 'stage'])
  await writeFile(join(old, 'settings.json'), '{}')
  await takeOver(old, now)
  expect(await readdir(now)).not.toContain('settings.json')
})

test("the old app's projects may be opened; a folder it did not know only when the person says so", async () => {
  const mine = join(root, 'mine')
  const other = join(root, 'mine-other')
  for (const folder of [mine, other]) await mkdir(folder)
  await writeFile(join(other, 'a.tja'), 'x')
  await mkdir(join(root, 'data'))
  await writeFile(join(root, 'data/projects.json'), JSON.stringify([{ folder: mine, lastOpened: '' }, null, { folder: 3 }, { folder: 'not/absolute' }]))

  const no = await folders(false)
  expect(await no.folders.open(mine, false)).toEqual({ path: mine, name: 'mine', writable: true, allowed: true })
  expect(await no.folders.open(join(root, 'gone'), true)).toBeNull()
  expect(await no.folders.open(other, false)).toMatchObject({ allowed: false, writable: false })
  expect(no.asked).toEqual([])
  await expect(no.folders.open(other, true)).rejects.toMatchObject({ key: 'FolderNotAllowed' })
  await expect(no.folders.read(other, 'a.tja')).rejects.toMatchObject({ key: 'FolderNotAllowed' })
  // The page can write projects.json: what it puts there later opens nothing.
  await no.data.write('projects.json', JSON.stringify([{ folder: other }]))

  const yes = await folders(true)
  expect(await yes.folders.open(other, false)).toMatchObject({ allowed: false })
  expect(await yes.folders.open(other, true)).toMatchObject({ allowed: true, writable: true })
  expect(yes.asked).toEqual([other])
  expect(new TextDecoder().decode((await yes.folders.read(other, 'a.tja'))!)).toBe('x')
  expect((await folders()).folders.isAllowed(other)).toBe(true)
})

test('files stay in their folder', async () => {
  const { folders: some } = await folders()
  const mine = join(root, 'mine')
  await mkdir(mine)
  await writeFile(join(root, 'secret'), 'x')
  await some.allow(mine)
  for (const name of ['../secret', 'a/../../secret', '..\\secret', '', '.', 'C:\\x', 'a\0b']) {
    expect(() => inside(mine, name), name).toThrow()
    await expect(some.write(mine, name, 'x'), name).rejects.toThrow()
  }
  await expect(some.read(`${mine}/..`, 'secret')).rejects.toThrow()
  expect(() => some.checkFile(join(root, 'secret'))).toThrow()
  await some.allowFile(join(root, 'secret'))
  expect(some.checkFile(join(root, 'secret'))).toBe(join(root, 'secret'))
  await some.write(mine, 'sub/a.ogg', new Uint8Array([1, 2]))
  expect([...(await some.read(mine, 'sub/a.ogg'))!]).toEqual([1, 2])
  expect(await some.read(mine, 'none')).toBeNull()
  expect(await some.read(mine, 'sub')).toBeNull()
})

test('a chart that is picked brings its folder', async () => {
  const { folders: some } = await folders()
  const mine = join(root, 'mine')
  await mkdir(mine)
  await some.allowFile(join(mine, 'a.ogg'))
  expect(some.isAllowed(mine)).toBe(false)
  await some.allowFile(join(mine, 'a.tja'))
  expect(some.isAllowed(mine)).toBe(true)
})

test('lists files with those in folders, without hidden ones and loops', async () => {
  await mkdir(join(root, 'a/b'), { recursive: true })
  await mkdir(join(root, '.git'))
  for (const name of ['x.tja', '.hidden', 'x.tja.1-1.saving', 'a/b/y.ogg', '.git/z']) await writeFile(join(root, name), '')
  await symlink(root, join(root, 'a/loop'))
  await symlink(join(root, 'x.tja'), join(root, 'link.tja'))
  expect(await listFiles(root, true)).toEqual(['a/b/y.ogg', 'link.tja', 'x.tja'])
  expect(await listFiles(root, false)).toEqual(['link.tja', 'x.tja'])
})

test('makes project folders where they usually are, and elsewhere only when that was chosen', async () => {
  const { folders: some, asked } = await folders(false)
  const made = await some.create('夏祭り', null)
  expect(made).toMatchObject({ path: join(root, 'Documents/OurTaikoEdit/夏祭り'), allowed: true, writable: true })
  // An empty one is taken (Finder leaves its own file in one).
  await writeFile(join(made.path, '.DS_Store'), '')
  await some.create('夏祭り', null)
  await writeFile(join(made.path, 'a.tja'), '')
  await expect(some.create('夏祭り', null)).rejects.toMatchObject({ key: 'FolderNotEmpty' })
  for (const name of ['', '..', 'a/b', 'a\\b']) await expect(some.create(name, null), name).rejects.toMatchObject({ key: 'FolderNameBad' })

  const place = join(root, 'elsewhere')
  await expect(some.create('x', place)).rejects.toMatchObject({ key: 'FolderNotAllowed' })
  expect(asked).toEqual([place])
  await some.allowParent(place)
  expect((await some.create('x', place)).allowed).toBe(true)
  // Making folders there is not reading what else is there.
  expect(some.isAllowed(place)).toBe(false)
})

test("the app's scheme serves the build and nothing beside it", async () => {
  const site = join(root, 'dist')
  await mkdir(join(site, 'assets'), { recursive: true })
  await writeFile(join(site, 'index.html'), '<p>')
  await writeFile(join(site, 'assets/a b.js'), '0123456789')
  await writeFile(join(root, 'secret'), 'x')
  const get = (path: string, range?: string) => serve(new Request(`${ORIGIN}${path}`, range ? { headers: { Range: range } } : {}), site)

  const page = await get('/')
  expect(await page.text()).toBe('<p>')
  expect(page.headers.get('Content-Type')).toContain('text/html')
  expect(page.headers.get('Content-Security-Policy')).toBe(POLICY)
  expect((await get('/assets/a%20b.js?worker#x')).headers.get('Content-Type')).toContain('text/javascript')
  for (const path of ['/..%2fsecret', '/%2e%2e/secret', '/assets', '/none.js']) expect((await get(path)).status, path).toBe(404)
  expect((await get('/%zz')).status).toBe(400)
  expect((await serve(new Request('app://elsewhere/index.html'), site)).status).toBe(404)

  for (const [range, body, about] of [
    ['bytes=2-4', '234', 'bytes 2-4/10'],
    ['bytes=7-', '789', 'bytes 7-9/10'],
    ['bytes=-2', '89', 'bytes 8-9/10'],
    ['bytes=8-99', '89', 'bytes 8-9/10'],
  ]) {
    const part = await get('/assets/a%20b.js', range)
    expect([part.status, await part.text(), part.headers.get('Content-Range')]).toEqual([206, body, about])
  }
  expect((await get('/assets/a%20b.js', 'bytes=10-')).status).toBe(416)
})

test('the menu speaks the chosen language, else the first of the computer it can', () => {
  expect(languageOf('ja', ['zh-Hans-CN'])).toBe('ja')
  expect(languageOf('system', ['fr-FR', 'zh-Hans-CN', 'en'])).toBe('zh')
  expect(languageOf(undefined, ['fr-FR'])).toBe('en')
  expect(sayIn('zh')('MenuQuit', 'OurTaikoEdit')).toBe('退出 OurTaikoEdit')
})

test('a file dialog gets the extensions of an <input>', () => {
  expect(extensionsOf('.zip,.TJA, audio/*,.ogg')).toEqual(['zip', 'tja', 'ogg'])
  expect(extensionsOf('')).toEqual([])
})
