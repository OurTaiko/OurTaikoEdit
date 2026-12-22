import { spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { convertArguments, DEFAULTS, formats } from '@/media/formats'
import { mediaInfo } from '@/media/info'
import { checkArguments, FfmpegRunner, FfmpegTools, findOnSystem } from '../desktop/ffmpeg'
import { canonical, readManifest, TRUSTED } from '../desktop/manifest'

const windows = process.platform === 'win32'
const key = generateKeyPairSync('ed25519')
const keys = { test: key.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64') }
const ADDRESS = 'https://example.invalid/tools/ffmpeg/manifest.json'

let root: string
let server: Server | null = null
beforeEach(async () => void (root = await realpath(await mkdtemp(join(tmpdir(), 'ourtaikoedit-ffmpeg-test-')))))
afterEach(async () => {
  server?.close()
  server = null
  await rm(root, { recursive: true, force: true })
})

const manifest = ({ version = '8.0-1', published = '2026-11-20T00:00:00Z', url = '8.0-1/osx-arm64/ffmpeg.zip', sha256 = 'a'.repeat(64), size = 10, kind = 'ourtaikoedit-ffmpeg' } = {}) => ({
  kind,
  version,
  published,
  source: `${version}/source/`,
  platforms: { 'osx-arm64': { url, sha256, size } },
})
const signed = (about: object, by = key.privateKey, keyId = 'test') =>
  JSON.stringify({ ...about, signature: { algorithm: 'Ed25519', keyId, value: sign(null, Buffer.from(canonical(about)), by).toString('base64') } })

test('a signed manifest is read, its addresses against its own', () => {
  const read = readManifest(signed(manifest()), ADDRESS, keys)
  expect(read).toMatchObject({ version: '8.0-1', published: Date.UTC(2026, 10, 20) })
  expect(read.packages.get('osx-arm64')?.url).toBe('https://example.invalid/tools/ffmpeg/8.0-1/osx-arm64/ffmpeg.zip')
  expect(canonical({ b: [1, 'é"\n'], a: { d: true, c: null } })).toBe('{"a":{"c":null,"d":true},"b":[1,"é\\"\\n"]}')
  expect(Object.values(TRUSTED).map((each) => Buffer.from(each, 'base64').length)).toEqual([32])
})

test('a changed, unsigned or strangely signed manifest is refused', () => {
  const read = (json: string) => () => readManifest(json, ADDRESS, keys)
  expect(read(signed(manifest()).replace('8.0-1/osx-arm64', 'https://evil.invalid'))).toThrow(/signature/)
  expect(read(JSON.stringify(manifest()))).toThrow(/not signed/)
  expect(read(signed(manifest(), generateKeyPairSync('ed25519').privateKey))).toThrow(/signature/)
  expect(read(signed(manifest(), key.privateKey, 'nobody'))).toThrow(/key/)
  expect(read(signed(manifest(), key.privateKey, 'constructor'))).toThrow(/key/)
  expect(read(signed(manifest({ kind: 'rhythmhub-release' })))).toThrow(/something else/)
  expect(read(signed(manifest({ url: 'ftp://example.invalid/x.zip' })))).toThrow(/web/)
  expect(read(signed(manifest({ version: '../x' })))).toThrow(/version/)
})

/** Serves a package with a stand-in ffmpeg (a script that says what ffmpeg says) and its manifest. */
async function publish(version: string, published: string, { say = 'ffmpeg version test', broken = false } = {}): Promise<string> {
  const zip = new JSZip().file('ffmpeg', `#!/bin/sh\necho '${say}'\n`).file('ffprobe', '#!/bin/sh\n').file('LICENSE.txt', 'GPL')
  const bytes = await zip.generateAsync({ type: 'nodebuffer' })
  const about = signed(manifest({ version, published, url: `${version}/ffmpeg.zip`, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }))
  if (broken) bytes[bytes.length - 1] ^= 1
  server?.close()
  server = createServer((request, response) => void response.end(request.url === '/manifest.json' ? about : request.url === `/${version}/ffmpeg.zip` ? bytes : undefined))
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/manifest.json`
}
const toolsAt = (address: string, platform: string | null = 'osx-arm64') => new FfmpegTools(join(root, 'data'), address, keys, platform)
const never = new AbortController().signal

test.skipIf(windows)('a package is downloaded, checked, tried and put in place of the older', async () => {
  let tools = toolsAt(await publish('8.0-1', '2026-11-20T00:00:00Z'))
  expect(await tools.offer()).toMatchObject({ version: '8.0-1' })
  const seen: [number, number][] = []
  await tools.install((done, total) => seen.push([done, total]), never)
  expect(seen.at(-1)![0]).toBe(seen.at(-1)![1])
  expect(await readdir(tools.folder)).toEqual(['8.0-1'])
  expect(await tools.status(null)).toMatchObject({ origin: 'downloaded', downloaded: '8.0-1', path: join(tools.folder, '8.0-1/ffmpeg') })
  expect(await tools.offer()).toBeNull()

  tools = toolsAt(await publish('8.1-1', '2026-12-01T00:00:00Z'))
  await tools.install(() => {}, never)
  expect(await readdir(tools.folder)).toEqual(['8.1-1'])
  // An old manifest served again.
  tools = toolsAt(await publish('8.0-1', '2026-11-20T00:00:00Z'))
  expect(await tools.offer()).toBeNull()
  await tools.install(() => {}, never)
  expect(await readdir(tools.folder)).toEqual(['8.1-1'])

  // One chosen comes first; one chosen that is gone is none.
  const chosen = join(tools.folder, '8.1-1/ffmpeg')
  expect(await tools.status(chosen)).toMatchObject({ origin: 'chosen', path: chosen })
  expect(await tools.status(join(root, 'missing'))).toMatchObject({ origin: null, path: null, downloaded: '8.1-1' })
  await tools.remove()
  expect(await tools.installed()).toBeNull()
})

test.skipIf(windows)('a download that does not match, does not run or is stopped leaves nothing', async () => {
  const none = async (tools: FfmpegTools) => {
    expect(await tools.installed()).toBeNull()
    expect(existsSync(tools.folder) ? await readdir(tools.folder) : []).toEqual([])
  }
  let tools = toolsAt(await publish('8.0-1', '2026-11-20T00:00:00Z', { broken: true }))
  await expect(tools.install(() => {}, never)).rejects.toThrow(/SHA-256/)
  await none(tools)
  tools = toolsAt(await publish('8.0-2', '2026-11-21T00:00:00Z', { say: 'something else' }))
  await expect(tools.install(() => {}, never)).rejects.toMatchObject({ key: 'FfmpegNotOne' })
  await none(tools)
  const stop = new AbortController()
  tools = toolsAt(await publish('8.0-3', '2026-11-22T00:00:00Z'))
  await expect(tools.install(() => stop.abort(), stop.signal)).rejects.toMatchObject({ name: 'AbortError' })
  await none(tools)
  tools = toolsAt('http://127.0.0.1:1/none', null)
  expect(await tools.offer()).toBeNull()
})

test('arguments may name only the files that are given', () => {
  const fine = ['-i', 'input.wav', '-af', 'loudnorm=I=-14:TP=-1,asetnsamples=n=4096:p=0', '-vf', "scale='min(1280,iw)':-2,fps=30000/1001", '-metadata', 'title=https://a/b ../c', '-c:v', 'libx264', 'output.ogg']
  expect(() => checkArguments(fine)).not.toThrow()
  for (const bad of ['/etc/hosts', '../x.wav', '~/x', 'C:\\x', 'file:///x', 'http://a/b', 'concat:a|/etc/hosts', 'movie=/etc/hosts', "movie='/etc/hosts'", 'movie=\\/etc/hosts', 'subtitles=a/../../b', '\\\\server\\x', '-safe'])
    expect(() => checkArguments(['-i', bad, 'output.wav']), bad).toThrow()
})

const ffmpeg = findOnSystem()
const encoders = ffmpeg ? spawnSync(ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout : ''

test.skipIf(!ffmpeg || !encoders.includes('libvorbis') || !encoders.includes('libmp3lame'))(
  'the ffmpeg of this computer makes every audio format, from a file where it is and from bytes',
  async () => {
    const temporary = join(root, 'temporary')
    await mkdir(temporary)
    const runner = new FfmpegRunner(temporary)
    const path = join(root, 'a tone.wav')
    const tone = await runner.run(ffmpeg!, { id: 0, args: ['-f', 'lavfi', '-i', 'sine=d=2', 'output.wav'], inputs: [], outputs: ['output.wav'], anyCode: false }, () => {})
    await writeFile(path, tone.outputs[0][1])
    const probe = await runner.run(ffmpeg!, { id: 0, args: ['-hide_banner', '-i', 'input.wav'], inputs: [{ name: 'input.wav', file: { path } }], outputs: [], anyCode: true }, () => {})
    const audio = formats('native').filter((each) => each.videoCodecs.length === 0)
    expect(audio.length).toBeGreaterThan(3)
    for (const { id, extension } of audio) {
      const output = `output.${extension}`
      const args = convertArguments('native', mediaInfo(probe.log), { ...DEFAULTS, format: id, normalize: true }, { start: 0.5, end: 1.5 }, 'input.wav', output)
      for (const file of [{ path }, { data: new Uint8Array(await readFile(path)) }]) {
        const lines: string[] = []
        const { code, outputs } = await runner.run(ffmpeg!, { id: 1, args, inputs: [{ name: 'input.wav', file }], outputs: [output], anyCode: false }, (said) => lines.push(...said))
        expect([code, outputs[0][1].length > 1000, lines.some((line) => line.includes('time='))], id).toEqual([0, true, true])
      }
    }
    expect(await readdir(temporary)).toEqual([])
  },
  60_000,
)

test.skipIf(!ffmpeg)('a failure says what ffmpeg said, a stop ends it; neither leaves a file', async () => {
  const temporary = join(root, 'temporary')
  await mkdir(temporary)
  const runner = new FfmpegRunner(temporary)
  const job = (id: number, args: string[]) => ({ id, args, inputs: [{ name: 'input.wav', file: { data: new TextEncoder().encode('not audio') } }], outputs: ['output.wav'], anyCode: false })
  await expect(runner.run(ffmpeg!, job(1, ['-i', 'input.wav', 'output.wav']), () => {})).rejects.toThrow(/input\.wav|Invalid data/)
  const probe = await runner.run(ffmpeg!, { ...job(2, ['-i', 'input.wav']), anyCode: true }, () => {})
  expect(probe.code).not.toBe(0)
  expect(probe.log).toContain('Invalid data')
  const long = runner.run(ffmpeg!, job(3, ['-re', '-f', 'lavfi', '-i', 'sine=d=600', 'output.wav']), () => runner.stop(3))
  await expect(long).rejects.toMatchObject({ name: 'AbortError' })
  expect(await readdir(temporary)).toEqual([])
}, 30_000)
