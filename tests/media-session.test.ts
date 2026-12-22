import { expect, test, vi } from 'vitest'
import { trackOf } from '@/media/preview'
import { createSession } from '@/media/session'
import { moveEnd } from '@/media/TrimWaveform'
import type { FfmpegRun, Folder, PickedFile, Platform } from '@/platform'

const file = (name: string, says: string): PickedFile => ({ name, path: `/songs/${name}`, bytes: async () => new TextEncoder().encode(says) })
const song = (name: string) => file(name, "Duration: 00:00:10.00\n  Stream #0:0: Audio: mp3, 44100 Hz, stereo, fltp, 320 kb/s")

function setUp(change: { onMade?: (name: string, data: Uint8Array) => void; format?: string; convert?: (run: FfmpegRun) => Promise<void> } = {}) {
  const saved: string[] = []
  const formats: string[] = []
  const platform = {
    kind: 'browser',
    async saveFile(name: string) {
      saved.push(name)
      return name !== 'refused.ogg'
    },
    ffmpeg: {
      kind: 'native',
      describe: async () => 'ffmpeg',
      prepare: async () => {},
      async run(run: FfmpegRun) {
        run.signal?.throwIfAborted()
        if (run.anyCode) return { code: 1, log: new TextDecoder().decode(await (run.inputs[0].file as PickedFile).bytes()), outputs: new Map() }
        await change.convert?.(run)
        return { code: 0, log: '', outputs: new Map(run.outputs.map((name) => [name, new Uint8Array(1)])) }
      },
    },
  } as unknown as Platform
  const mayReplace = vi.fn(async (name: string) => name !== 'keep.ogg')
  const session = createSession({ platform, format: change.format ?? 'ogg', onFormat: (id) => formats.push(id), onMade: change.onMade, mayReplace })
  const status = () => session.getState().items.map((item) => item.status)
  const read = async (...files: PickedFile[]) => {
    session.add(files)
    await session.look()
    await vi.waitFor(() => expect(status()).not.toContain('reading'))
  }
  return { session, saved, formats, mayReplace, status, read }
}

test('files are read once, converted in turn and handed over under names of their own', async () => {
  const { session, saved, status, read } = setUp()
  await read(song('a.mp3'), song('a.wav'), file('notes.txt', 'Invalid data'), song('refused.mp3'))
  session.add([song('a.mp3')])
  expect(status()).toEqual(['ready', 'ready', 'unreadable', 'ready'])
  await session.start()
  expect(saved).toEqual(['a.ogg', 'a (2).ogg', 'refused.ogg'])
  expect(status()).toEqual(['done', 'done', 'unreadable', 'cancelled'])
  expect(session.getState()).toMatchObject({ running: null, ended: { done: 2, failed: 0, stopped: false } })
})

test('one that fails does not end the others, a stop does', async () => {
  let count = 0
  const { session, status, read } = setUp({
    async convert(run) {
      run.onLog?.('size= 1KiB time=00:00:05.00 bitrate')
      if (++count === 1) throw new Error('No such encoder')
      session.stop()
      run.signal!.throwIfAborted()
    },
  })
  await read(song('a.mp3'), song('b.mp3'), song('c.mp3'))
  await session.start()
  expect(status()).toEqual(['failed', 'cancelled', 'cancelled'])
  expect(session.getState().items[0]).toMatchObject({ error: 'No such encoder', progress: 0.5 })
  expect(session.getState().ended).toEqual({ done: 0, failed: 1, stopped: true })
})

test('into a folder, a file that is there is only replaced when that is wanted', async () => {
  const { session, saved, status, mayReplace, read } = setUp()
  const written: string[] = []
  session.setFolder({ list: async () => ['Keep.ogg', 'over.ogg'], write: async (name: string) => void written.push(name) } as unknown as Folder)
  await read(song('keep.mp3'), song('over.mp3'), song('new.mp3'))
  await session.start()
  expect(mayReplace.mock.calls).toEqual([['keep.ogg'], ['over.ogg']])
  expect(written).toEqual(['over.ogg', 'new.ogg'])
  expect(status()).toEqual(['cancelled', 'done', 'done'])
  expect(saved).toEqual([])
})

test("a song alone does not get a video's format, and another format starts from its own defaults", async () => {
  const made: string[] = []
  const { session, formats, saved, read } = setUp({ format: 'mp4', onMade: (name) => void made.push(name) })
  await read(song('a.mp3'))
  expect(session.getState().options.format).toBe('ogg')
  session.choose({ quality: 8 })
  session.choose({ format: 'mp3' })
  expect(session.getState().options).toMatchObject({ format: 'mp3', quality: null, audioCodec: 'auto' })
  expect(formats).toEqual(['ogg', 'mp3'])
  await session.start()
  expect([made, saved]).toEqual([['a (2).mp3'], []])
})

test("the part's ends keep apart, and an end at the file's end is none", () => {
  expect(moveEnd({ start: 2, end: 5 }, 'start', 9, 10)).toEqual({ start: 4.9, end: 5 })
  expect(moveEnd({ start: 2, end: 5 }, 'end', 1, 10)).toEqual({ start: 2, end: 2.1 })
  expect(moveEnd({ start: 2, end: 5 }, 'end', 10, 10)).toEqual({ start: 2, end: null })
  expect(moveEnd({ start: 2, end: null }, 'start', -1, 10)).toEqual({ start: 0, end: null })
})

test('decoded samples become peaks against the loudest', () => {
  const samples = new Float32Array(44100 * 2)
  samples[10] = -0.25
  samples[44100] = 0.5
  // As it may come out of a larger buffer, not on a float's boundary.
  const shifted = new Uint8Array(samples.byteLength + 1)
  shifted.set(new Uint8Array(samples.buffer), 1)
  const track = trackOf(shifted.subarray(1))
  expect(track.duration).toBe(1)
  expect(track.peaks).toHaveLength(4000)
  expect([track.peaks[0], Math.max(...track.peaks), track.peaks.indexOf(1)]).toEqual([0.5, 1, 2000])
  expect(trackOf(new Uint8Array()).peaks).toHaveLength(0)
})
