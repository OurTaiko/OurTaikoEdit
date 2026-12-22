import { describe, expect, test } from 'vitest'
import {
  audioEncoder,
  commandLine,
  convertArguments,
  decide,
  DEFAULTS,
  findFormat,
  formats,
  outputName,
  splitArguments,
  WHOLE,
  type Kind,
  type Options,
  type Trim,
} from '@/media/formats'
import { mediaInfo, type MediaInfo } from '@/media/info'
import { lastLines, progressOf } from '@/media/log'

// An H.264 video with a Japanese AAC track and an APAC one this ffmpeg cannot decode, plus cover art.
const video = mediaInfo(`Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'in0.mp4':
  Metadata:
    title           : Duration: none, Audio: some
  Duration: 00:02:05.50, start: 0.000000, bitrate: 4000 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1920x1080 [SAR 1:1 DAR 16:9], 3800 kb/s, 59.94 fps, 59.94 tbr, 60k tbn (default)
  Stream #0:1[0x2](jpn): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 192 kb/s (default)
  Stream #0:2[0x3](und): Audio: none (apac / 0x63617061), 48000 Hz, 4 channels
  Stream #0:3[0x4](und): Video: mjpeg (Baseline), yuvj420p(pc), 600x600, 90k tbr, 90k tbn (attached pic)
At least one output file must be specified`)

const song = (codec = 'mp3', channels = 2): MediaInfo => ({
  duration: 90,
  audio: [{ codec, unsupported: false, language: '', sampleRate: 44100, channels, layout: '' }],
  video: null,
})
const options = (change: Partial<Options> = {}): Options => ({ ...DEFAULTS, ...change })
const line = (change: Partial<Options>, info: MediaInfo = song(), kind: Kind = 'native', trim: Trim = WHOLE) =>
  convertArguments(kind, info, options(change), trim, 'in', 'out').join(' ')

test("ffmpeg's description of a file is read", () => {
  expect(video.duration).toBe(125.5)
  expect(video.video).toEqual({ codec: 'h264', width: 1920, height: 1080, fps: 59.94 })
  expect(video.audio).toEqual([
    { codec: 'aac', unsupported: false, language: 'jpn', sampleRate: 48000, channels: 2, layout: 'stereo' },
    { codec: 'apac', unsupported: true, language: '', sampleRate: 48000, channels: 4, layout: '4 channels' },
  ])
  // A song with a cover has no picture; a length that is not known is none.
  const ogg = mediaInfo(`Input #0, ogg, from 'a.ogg':\r
  Duration: N/A, start: 0.000000, bitrate: N/A\r
  Stream #0:0: Audio: vorbis, 44100 Hz, 5.1(side), fltp, 499 kb/s\r
  Stream #0:1: Video: png, rgb24(pc), 500x500, 90k tbr, 90k tbn (attached pic)\r`)
  expect(ogg).toEqual({ duration: null, video: null, audio: [{ codec: 'vorbis', unsupported: false, language: '', sampleRate: 44100, channels: 6, layout: '5.1(side)' }] })
  expect(mediaInfo('in0.txt: Invalid data found when processing input')).toEqual({ duration: null, audio: [], video: null })
})

test("the log's progress and last words", () => {
  expect(progressOf('size=     256KiB time=00:01:02.50 bitrate=  33.6kbits/s speed= 125x')).toBe(62.5)
  expect(progressOf('size=N/A time=N/A bitrate=N/A')).toBeNull()
  // Before the first packet ffmpeg may write a time below zero.
  expect(progressOf('time=-00:00:00.02 bitrate')).toBeNull()
  expect(lastLines(['a', 'b', '', ' c ', 'd', 'Aborted()'])).toBe('b\nc\nd')
  expect(lastLines([])).toBe('ffmpeg failed.')
})

test('a track that fits is copied unless something changes it', () => {
  const copies = (info: MediaInfo, change: Partial<Options>) => {
    const { audioCopy, videoCopy } = decide('native', info, options(change))
    return [audioCopy, videoCopy]
  }
  expect(copies(song('vorbis'), { format: 'ogg' })).toEqual([true, false])
  expect(copies(song('mp3'), { format: 'ogg' })).toEqual([false, false])
  for (const change of [{ volumeDb: -3 }, { normalize: true }, { fadeOut: 1 }, { sampleRate: 48000 }, { channels: 1 }, { audioCodec: 'libvorbis' }])
    expect(copies(song('vorbis'), change)).toEqual([false, false])
  // WAV is always written as PCM; MKV takes anything.
  expect(copies(song('pcm_s16le'), { format: 'wav' })).toEqual([false, false])
  expect(copies(video, { format: 'mkv' })).toEqual([true, true])
  expect(copies(video, { format: 'mp4', height: 720 })).toEqual([true, false])
  expect(copies(video, { format: 'webm' })).toEqual([false, false])
})

test('a track that cannot be decoded is passed over', () => {
  expect(decide('native', video, options({ format: 'mp3', audioTrack: 1 }))).toMatchObject({ audioIndex: 0, source: { codec: 'aac' } })
  const none = { ...video, audio: [video.audio[1]] }
  expect(decide('native', none, options()).source).toBeNull()
  expect(line({}, none)).not.toContain('0:a')
})

test('a song to OGG, cut, faded and normalized', () => {
  const change = { normalize: true, fadeOut: 2, volumeDb: -1.5 }
  expect(line(change, song(), 'native', { start: 10, end: 70 })).toBe(
    '-hide_banner -nostdin -y -ss 10 -i in -t 60 -map 0:a:0 -map_metadata 0 -c:a libvorbis -q:a 5 -ar 44100 ' +
      '-af volume=-1.5dB,loudnorm=I=-16:TP=-1.5:LRA=11,asetnsamples=n=4096:p=0,afade=t=out:st=58:d=2 out',
  )
  // A fade as long as the part, or of a file whose length is not known, has no place to start.
  expect(line({ fadeOut: 60 }, song(), 'native', { start: 10, end: 70 })).not.toContain('afade')
  expect(line({ fadeOut: 2 }, { ...song(), duration: null })).not.toContain('afade')
})

test('each encoder gets its own settings', () => {
  expect(line({ format: 'mp3', audioCodec: 'libmp3lame' })).toContain('-c:a libmp3lame -q:a 2 -id3v2_version 3')
  expect(line({ format: 'mp3', audioCodec: 'libmp3lame', vbr: false, bitrate: 320 })).toContain('-c:a libmp3lame -b:a 320k')
  expect(line({ format: 'm4a' })).toContain('-c:a aac -b:a 192k')
  expect(line({ format: 'opus', sampleRate: 44100, channels: 2 })).toContain('-c:a libopus -b:a 128k -ac 2')
  expect(line({ format: 'opus', sampleRate: 44100 })).not.toContain('-ar')
  expect(line({ format: 'opus', sampleRate: 44100, normalize: true })).toContain('-ar 48000 -af loudnorm')
  expect(line({ format: 'flac', flacLevel: 8, sampleRate: 48000 })).toContain('-c:a flac -compression_level 8 -ar 48000')
  expect(line({ format: 'wav', pcmDepth: 'pcm_s24le', keepMetadata: false })).toContain('-map_metadata -1 -c:a pcm_s24le')
  expect(line({ format: 'mp4', crf: 20, preset: 'slow', height: 720, fps: 30 }, video)).toContain(
    '-c:v libx264 -crf 20 -preset slow -pix_fmt yuv420p -vf scale=-2:720 -r 30 -movflags +faststart -c:a copy',
  )
  expect(line({ format: 'webm' }, video)).toContain('-map 0:v:0? -map 0:a:0')
  expect(line({ format: 'webm' }, video)).toMatch(/-c:v libvpx-vp9 -crf 32 -b:v 0 .*-c:a libopus/)
  expect(line({ format: 'mkv', extra: '-metadata title="a b"' }, video)).toMatch(/-c:a copy -metadata title=a b out$/)
  // Values another encoder left behind are not used.
  expect(line({ format: 'ogg', quality: 7, crf: 99 })).toContain('-q:a 5')
  expect(line({ format: 'mp4', crf: 99, height: 360 }, video)).toContain('-crf 51')
})

test("the browser's ffmpeg gets its own encoders", () => {
  expect(line({ format: 'opus' }, song('aac', 6), 'wasm')).toContain('-c:a opus -b:a 128k -strict -2 -ar 48000 -ac 2')
  expect(line({ format: 'webm' }, video, 'wasm')).toContain('-c:v libvpx -crf 10 -b:v 2M -deadline realtime -cpu-used 8')
  expect(line({ format: 'mp4', fps: 30 }, video, 'wasm')).toContain('-preset veryfast')
  expect(formats('wasm').some((format) => format.videoCodecs.includes('libvpx-vp9') || format.audioCodecs.includes('libopus'))).toBe(false)
  // A choice of the desktop's is not kept where it does not exist.
  expect(audioEncoder('wasm', options({ format: 'opus', audioCodec: 'libopus' }))).toBe('opus')
  expect(findFormat('native', 'nothing').id).toBe('ogg')
})

test('extra arguments are split as a shell would', () => {
  expect(splitArguments(`-metadata "title=a b"  it\\'s 'x\\y' "" "q\\"q"`)).toEqual(['-metadata', 'title=a b', "it's", 'x\\y', '', 'q"q'])
  expect(splitArguments('   ')).toEqual([])
  const words = ['-i', 'my "song".mp3', 'C:\\a b', "it's", '$HOME', 'out.ogg']
  expect(commandLine(['-i', 'my song.mp3', 'out.ogg'])).toBe('ffmpeg -i "my song.mp3" out.ogg')
  expect(splitArguments(commandLine(words)).slice(1)).toEqual(words)
})

describe('the name of what is made', () => {
  const ogg = findFormat('native', 'ogg')
  test("is the input's with the other extension, never one that is there", () => {
    expect(outputName('a/song.v2.mp3', ogg, new Set())).toBe('song.v2.ogg')
    expect(outputName('Song.OGG', ogg, new Set())).toBe('Song (2).ogg')
    expect(outputName('song.wav', ogg, new Set(['Song.ogg', 'song (2).ogg']))).toBe('song (3).ogg')
    expect(outputName('.hidden', ogg, new Set())).toBe('.hidden.ogg')
  })
})
