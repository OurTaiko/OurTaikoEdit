// What src/tja/language.ts does that the old app did not, or that its answers about charts
// (language-reference.test.ts) do not show.

import { BranchRoute } from 'tjaparser'
import { describe, expect, test } from 'vitest'
import { LOOKS } from '@/code/colours'
import { applyEdits } from '@/model/text'
import { HIGHLIGHT_KINDS, createTja } from '@/tja'

const chart = (body: string, headers = ''): string => `BPM:120\n${headers}COURSE:Oni\nLEVEL:5\n#START\n${body}\n#END\n`

describe('commands', () => {
  const commands = (text: string): unknown[] =>
    createTja()
      .analyze(text, 0)
      .commands.map((c) => [c.name, c.value, c.time, c.branchId, c.route])

  test('know when and where they take effect', () => {
    const text = '10,\n#SCROLL 1.5\n#GOGOSTART\n1\n#BPMCHANGE 240\n0,\n#BRANCHSTART p,1,2\n#N\n#SCROLL 2\n1,\n#BRANCHEND\n#GOGOEND\n1,'
    expect(commands(chart(text))).toEqual([
      ['#SCROLL', '1.5', 2, -1, BranchRoute.Normal],
      ['#GOGOSTART', '', 2, -1, BranchRoute.Normal],
      ['#BPMCHANGE', '240', 3, -1, BranchRoute.Normal],
      ['#SCROLL', '2', 3.5, 0, BranchRoute.Normal],
      ['#GOGOEND', '', 4.5, -1, BranchRoute.Normal],
    ])
  })

  test('before a branch are every route’s, at the end of a route that route’s', () => {
    const text = '1,\n#SCROLL 2\n#BRANCHSTART p,1,2\n#GOGOSTART\n#N\n1,\n#SCROLL 3\n#E\n#SCROLL 4\n1,\n#GOGOEND\n#BRANCHEND\n#SCROLL 5'
    expect(commands(chart(text))).toEqual([
      ['#SCROLL', '2', 2, -1, BranchRoute.Normal],
      ['#GOGOSTART', '', 2, -1, BranchRoute.Normal],
      ['#SCROLL', '3', 4, 0, BranchRoute.Normal],
      ['#SCROLL', '4', 2, 0, BranchRoute.Expert],
      ['#GOGOEND', '', 4, 0, BranchRoute.Expert],
      ['#SCROLL', '5', 4, -1, BranchRoute.Normal],
    ])
  })
})

test('a #BRANCHSTART that does not read leaves the others with their own', () => {
  const { branches } = createTja().analyze(chart('#BRANCHSTART\n#N\n1,\n#BRANCHEND\n#BRANCHSTART r,1,2\n#N\n1,\n#BRANCHEND'), 0)
  expect(branches.at(-1)?.start.value).toBe('r,1,2')
  for (const branch of branches) expect(branch.start.time).toBe(branch.time)
})

test('never throws, whatever the text and block', () => {
  const tja = createTja()
  for (const text of ['', ' \n', '\uFEFF', '#START', 'COURSE:', chart('[1][2]1,'), chart('1,\n#BPMCHANGE 1e300\n1,')]) {
    for (const block of [-1, 0, 7]) expect(tja.analyze(text, block).text).toBe(text)
  }
  expect(tja.analyze('', 0).diagnostics).toEqual([])
  tja.messageLanguage = 'zh'
  const [first] = tja.analyze('TITLE:X\n', 0).diagnostics
  expect(first).toEqual({ source: { line: 1, column: 1, length: 0 }, message: '还没有谱面：请添加 COURSE: 以及 #START … #END 段落。', severity: 'information' })
})

test('reads the media a chart names', () => {
  const headers = 'LYRICS: a.lrc, b.vtt ,\nLYRICFILE:c.lrc\nBGMOVIE:movie.mp4\nMOVIEOFFSET:-1.5\nBGIMAGE: back.png\nSCENEPRESET: night \nWAVE:a.ogg\nWAVE:b.ogg\n'
  const { lyrics, movie, picture, scenePreset, audio } = createTja().analyze(chart('1,', headers), 0)
  expect({ lyrics, movie, picture, scenePreset, audio }).toEqual({
    lyrics: ['a.lrc', 'b.vtt'],
    movie: { file: 'movie.mp4', offset: -1.5 },
    picture: 'back.png',
    scenePreset: 'night',
    audio: 'b.ogg',
  })
  const none = createTja().analyze(chart('1,', 'BGMOVIE:\nBGIMAGE:\nSCENEPRESET:\nLYRICS:,\nWAVE:\n'), 0)
  expect([none.lyrics, none.movie, none.picture, none.scenePreset, none.audio]).toEqual([[], null, null, null, null])
})

test('a new chart reads without an error', () => {
  const tja = createTja()
  const { blocks, hasErrors, title, audio, diagnostics } = tja.analyze(tja.createTemplate('Song', 'song.ogg'), 0)
  expect([blocks.map((b) => b.name), hasErrors, title, audio, diagnostics]).toEqual([['Oni ★8'], false, 'Song', 'song.ogg', []])
  expect(tja.newBlockCourses(tja.analyze(tja.createTemplate('Song', null), 0)).map((c) => `${c.id} ${c.level}`)).toEqual([
    'Easy 3',
    'Normal 5',
    'Hard 6',
    'Edit 9',
  ])
})

test('branch conditions read as they are written', () => {
  const tja = createTja()
  const both = (written: string): string | null => {
    const read = tja.readBranchCondition(written)
    return read && tja.writeBranchCondition(read)
  }
  expect(tja.readBranchCondition(' P 50, 80 ,l')).toEqual({ kind: 'p', expert: '50', master: '80', bigOnly: true, less: true })
  expect(both('pp50,80')).toBe('pp,50,80')
  expect(both('RB, 5, 10, m')).toBe('RB,5,10')
  // d and s have no big-notes form.
  expect(both('D,1,2')).toBe('d,1,2')
  expect(both('S,1000,2000')).toBe('s,1000,2000')
  for (const wrong of ['', 'p', 'p,1', 'x,1,2', 'p,a,2', 'p,1,2,k', 'p,1,2,l,3']) expect(tja.readBranchCondition(wrong)).toBeNull()
  tja.messageLanguage = 'ja'
  expect(tja.branchConditions.map((c) => c.key)).toEqual(['p', 'pp', 'jp', 'd', 'jg', 'jb', 'r', 'rb', 's'])
  expect(tja.branchConditions[0]).toMatchObject({ name: '精度', bigOnly: '大音符のみ数える' })
  // No word is missing: a key without words is its own name.
  for (const c of tja.branchConditions) expect(`${c.name} ${c.description} ${c.bigOnly}`).not.toMatch(/Branch/)
})

describe('highlight', () => {
  const coloured = (text: string): string[] => {
    const lines = text.split(/\r\n|\r|\n/)
    return createTja()
      .highlight(text)
      .map((t) => `${t.kind}:${lines[t.line - 1].slice(t.column - 1, t.column - 1 + t.length)}`)
  }

  test('names what each stretch of a line is', () => {
    expect(
      coloured('\uFEFFTITLE: A b // c\r\ncourse:Oni\r\n#START P1\r\n#SCROLL 2/*x\r\n*/\r\n1122 30A4,\r\n7[12]08 9 56 CFGx\r\n#BRANCHSTART p,1\r\n#N\r\n#END'),
    ).toEqual([
      'headerKey:TITLE:',
      'headerValue:A b',
      'comment:// c',
      'course:course:',
      'headerValue:Oni',
      'block:#START',
      'block:P1',
      'command:#SCROLL',
      'commandArg:2',
      'comment:/*x',
      'comment:*/',
      'don:11',
      'ka:22',
      'bigDon:3',
      'blank:0',
      'bigDon:A',
      'bigKa:4',
      'comma:,',
      'balloon:7',
      'balloonCount:[12]',
      'blank:0',
      'roll:8',
      'balloon:9',
      'roll:56',
      'special:CFG',
      'branch:#BRANCHSTART',
      'commandArg:p,1',
      'branch:#N',
      'block:#END',
    ])
  })

  test('has a colour for every kind', () => {
    expect(HIGHLIGHT_KINDS.filter((kind) => !(kind in LOOKS))).toEqual([])
  })
})

test('formatting and quick fixes are edits on the text asked about', () => {
  const tja = createTja()
  const text = 'bpm:120\ncourse:Oni\nlevel:5\n#start\n1000,\n#scrol 2\n1000'
  const format = tja.format(text)
  expect(format && applyEdits(text, format.edits)).toBe('BPM:120\nCOURSE:Oni\nLEVEL:5\n#START\n1000,\n#SCROL 2\n1000')
  const analysis = tja.analyze(text, 0)
  // Another text asked about in between does not matter.
  tja.analyze(chart('1,'), 0)
  const [fix] = tja.actions(analysis, 6, 1).filter((a) => a.isQuickFix)
  expect(applyEdits(text, fix.edits)).toBe(text.replace('#scrol', '#SCROLL'))
})
