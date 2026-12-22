import { describe, expect, test } from 'vitest'
import { translate } from '@/i18n'
import { importChartImage } from '@/importers'
import { decodeChartImage, fitSubdivisions, subdivisionOffsets, timeSignature, verifyLongNotes, type DecodedChart, type DecodedMeasure } from '@/importers/chart-image'
import { DecodeError } from '@/importers/errors'
import { Pixels, readPng } from '@/importers/png'
import { blockBody, countReport, tjaOf } from '@/importers/tja'
import { createTja } from '@/tja'
import { drawChart, encodePng, pictureToPng, randomChart, type Drawn, type Picture } from './chart-image-picture'

const pixelsOf = (picture: Picture) => Pixels.fromRgba(picture.width, picture.height, picture.rgba)
const bar = (notes: string, commands: DecodedMeasure['commands'] = [], beats = 4) => ({ beats, notes, commands })
const decoded = (number: number, notes: string): DecodedMeasure => ({ number, ...bar(notes) })
const keyOf = async (work: () => unknown) => {
  try {
    await work()
  } catch (error) {
    return error instanceof DecodeError ? error.key : error
  }
  return null
}

/** Rolls that go on into the next row, big ones, a balloon, triplets, a tempo, a scroll and go-go time. */
const sample: Drawn = {
  bpm: 160,
  balloonHits: [6, 10],
  measures: [
    bar('1110101010010010'),
    bar('100000000100100000700000000000000000080000000000'),
    bar('1102201110222050', [{ noteIndex: 0, text: '#GOGOSTART' }]),
    bar('00000825'),
    bar('00000846'),
    bar('00000846', [{ noteIndex: 4, text: '#GOGOEND' }]),
    bar('00000008', [{ noteIndex: 0, text: '#BPMCHANGE 106.5' }]),
    bar('101101', [{ noteIndex: 0, text: '#SCROLL 1.32' }], 3),
    bar('3040', [], 4.5),
    bar('70080040'),
  ],
}

test('a measure gets the coarsest grid that holds what is drawn', () => {
  // The renderer rounds each position to a whole pixel, so an uneven division has uneven steps.
  expect(subdivisionOffsets(192, 4)).toEqual([0, 48, 96, 144])
  expect(subdivisionOffsets(96, 7)).toEqual([0, 14, 27, 41, 55, 69, 82])
  expect(fitSubdivisions([0, 48, 96, 144], 192)?.subdivisions).toBe(4)
  expect(fitSubdivisions([0, 12, 24, 84], 192)?.subdivisions).toBe(16)
  // Triplets and 32nds in one measure need the grid that has both.
  expect(fitSubdivisions([0, 16, 24, 32], 240)?.subdivisions).toBe(30)
  expect(fitSubdivisions([2], 512)?.subdivisions).toBe(205)
  // What no grid holds is refused, not moved to the nearest place.
  expect(fitSubdivisions([0, 1], 192)).toBeNull()
  expect([4, 4.5, 3, 2, 6].map(timeSignature)).toEqual(['4/4', '9/8', '3/4', '2/4', '6/4'])
})

test('every long note opens and closes once', () => {
  // A tail is often past its own measure.
  expect(() => verifyLongNotes([decoded(1, '7000'), decoded(2, '0080')], [12])).not.toThrow()
  for (const [notes, hits] of [
    [['7000', '0000'], [12]],
    [['7050', '0080'], [12]],
    [['0080'], []],
    [['7008'], []],
  ] as [string[], number[]][])
    expect(() => verifyLongNotes(notes.map((each, i) => decoded(i + 1, each)), hits)).toThrow(DecodeError)
})

describe('a picture', () => {
  const picture = drawChart(sample, [2, 1, 2, 2, 3])
  const chart = decodeChartImage(pixelsOf(picture))

  test('is read with its rolls over two rows, labels and go-go time', () => {
    expect(chart.bpm).toBe(160)
    expect(chart.balloonHits).toEqual([6, 10])
    expect(chart.pixelsPerBeat).toBe(48)
    expect(chart.measures.map(({ beats, notes, commands, unread }) => ({ beats, notes, commands, unread }))).toEqual(
      sample.measures.map((measure) => ({ ...measure, notes: measure.notes === '101101' ? '101101' : measure.notes === '3040' ? '34' : measure.notes, unread: undefined })),
    )
  })

  test('is written as TJA, commands between the notes they come before', () => {
    const text = tjaOf(chart, 'Test', 'song.ogg', blockBody(chart))
    expect(text).toMatch(/^TITLE:Test\n/)
    expect(text).toContain('\nBPM:160\nWAVE:song.ogg\n')
    expect(text).toContain('\nBALLOON:6,10\n')
    expect(text).toContain('\n0000\n#GOGOEND\n0846,\n#BPMCHANGE 106.5\n00000008,\n#MEASURE 3/4\n#SCROLL 1.32\n101101,\n#MEASURE 9/8\n34,\n#MEASURE 4/4\n70080040,\n#END\n')
    expect(countReport(chart)).toContain('10 measures')
  })

  test('a measure number without its line still starts a measure', () => {
    const off = [{ noteIndex: 0, text: '#BARLINEOFF' }]
    const on = [{ noteIndex: 0, text: '#BARLINEON' }]
    const measures = Array.from({ length: 13 }, (_, i) => bar('1210', i === 11 ? off : i === 12 ? on : []))
    const read = decodeChartImage(pixelsOf(drawChart({ bpm: 120, balloonHits: [], measures }, [4, 4, 5])))
    expect(read.measures.map((measure) => measure.commands)).toEqual(measures.map((measure) => measure.commands))
  })

  test('one more pixel at the top of a big note or roll does not move it', () => {
    const measures = [bar('3000'), bar('60000800')]
    const plain = drawChart({ bpm: 120, balloonHits: [], measures }, [2])
    // The disc's top row: 23 is where the first measure starts, 88 the row (lane top + 8).
    for (const x of [23 - 1, 23 + 192 - 1]) {
      const wider = { ...plain, rgba: plain.rgba.slice() }
      const at = (88 * plain.width + x) * 4
      wider.rgba.copyWithin(at, at + 4, at + 8)
      expect(wider.rgba).not.toEqual(plain.rgba)
      expect(decodeChartImage(pixelsOf(wider)).measures.map((measure) => measure.notes)).toEqual(['3', '60000800'])
    }
  })

  test('a drumroll under the note before it starts where its uncovered rows say', () => {
    // 48 positions of 4 pixels: the ka 12 pixels before hides most of the roll's start.
    const notes = '100200200000200200100200500000008000200000000000'
    const read = decodeChartImage(pixelsOf(drawChart({ bpm: 128, balloonHits: [], measures: [bar(notes), bar('1000')] }, [2])))
    expect(read.measures[0].notes).toBe(notes)
  })

  test('drawn again from what was read is the same picture', () => {
    let read = 0
    for (let seed = 100; seed < 130; seed++) {
      const { chart: random, lanes } = randomChart(seed)
      const drawn = drawChart(random, lanes)
      let back: DecodedChart
      try {
        back = decodeChartImage(pixelsOf(drawn))
      } catch (error) {
        // Too little shows of something: refused, which is what is asked of it.
        if (error instanceof DecodeError) continue
        throw error
      }
      if (back.measures.some((measure) => measure.unread !== undefined)) continue
      read++
      expect(Buffer.compare(drawn.rgba, drawChart(back, lanes, back.pixelsPerBeat).rgba), `seed ${seed}`).toBe(0)
    }
    expect(read).toBeGreaterThan(20)
  })
})

test('a measure that cannot be read is written empty and says why', () => {
  const chart: DecodedChart = {
    bpm: 120,
    pixelsPerBeat: 48,
    balloonHits: [null],
    measures: [decoded(1, '5000'), { ...decoded(2, ''), unread: 'why' }, decoded(3, '7008')],
  }
  // The roll the empty measure cuts is left for the chart's own warnings.
  expect(() => verifyLongNotes(chart.measures, chart.balloonHits)).not.toThrow()
  expect(blockBody(chart)).toEqual(['5000,', '// Measure 2 could not be read and is left empty: why', ',', '7008,'])
  expect(tjaOf(chart, '', null, blockBody(chart))).toContain('BALLOON:\n')
  expect(countReport(chart)).toContain('1 balloon(s)')
})

describe('importChartImage', () => {
  test('hands over a block the language reads back', async () => {
    const png = pictureToPng(drawChart(sample, [2, 1, 2, 2, 3]))
    const imported = await importChartImage(png)
    expect(imported).toMatchObject({ course: 'Oni', level: 0, title: null, block: { bpm: 160, balloonHits: [6, 10], report: null } })
    expect(imported.block.body).toContain('1110101010010010,')
    expect(imported.report).toContain('10 measures')
    const analysis = createTja().analyze(['BPM:160', 'COURSE:Oni', 'BALLOON:6,10', '#START', ...imported.block.body, '#END'].join('\n'), 0)
    expect(analysis.hasErrors).toBe(false)
    expect(analysis.measures).toHaveLength(10)
  })

  test('refuses what is not a chart image, with the reason and a hint', async () => {
    await expect(importChartImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))).rejects.toThrow(/not a PNG[^]*screenshot/)
    const grey = Array.from({ length: 8 }, () => new Uint8Array(24).fill(204))
    await expect(importChartImage(encodePng(8, 8, 2, 8, grey))).rejects.toThrow('No chart lanes')
    expect(translate('zh', 'ChartImageNotPng', [])).toContain('不是 PNG')
    expect(translate('ja', 'ChartImageNotPng', [])).toContain('PNG ファイルではありません')
  })
})

test('PNGs of every kind are read pixel for pixel', async () => {
  const rows = (width: number, height: number, sample: (x: number, y: number) => number[]) =>
    Array.from({ length: height }, (_, y) => Uint8Array.from(Array.from({ length: width }, (_, x) => sample(x, y)).flat()))
  const packed = (width: number, height: number, depth: number, sample: (x: number, y: number) => number) =>
    Array.from({ length: height }, (_, y) => {
      const row = new Uint8Array(Math.ceil((width * depth) / 8))
      for (let x = 0; x < width; x++) row[(x * depth) >> 3] |= sample(x, y) << (8 - depth - ((x * depth) % 8))
      return row
    })
  const expectPixels = (pixels: Pixels, width: number, height: number, colour: (x: number, y: number) => number[]) => {
    expect([pixels.width, pixels.height]).toEqual([width, height])
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const [r, g, b] = colour(x, y)
        expect(pixels.at(x, y)).toBe((r << 16) | (g << 8) | b)
      }
  }

  // Truecolour with and without alpha, 8 and 16 bits: each row filtered another way.
  const colour = (x: number, y: number) => [(x * 37 + y * 11) % 256, (x * 5 + y * 91) % 256, (x * y * 7 + 3) % 256]
  expectPixels(await readPng(encodePng(13, 11, 2, 8, rows(13, 11, colour))), 13, 11, colour)
  expectPixels(await readPng(encodePng(13, 11, 6, 8, rows(13, 11, (x, y) => [...colour(x, y), x * 20]))), 13, 11, colour)
  expectPixels(await readPng(encodePng(13, 11, 2, 16, rows(13, 11, (x, y) => colour(x, y).flatMap((each) => [each, 99])))), 13, 11, colour)
  // A palette at every depth it can have.
  const palette = Uint8Array.from(Array.from({ length: 256 }, (_, i) => [i, 255 - i, i * 3]).flat())
  for (const depth of [1, 2, 4, 8]) {
    const index = (x: number, y: number) => (x + y * 3) % (1 << depth)
    const png = encodePng(13, 7, 3, depth, packed(13, 7, depth, index), palette.subarray(0, 3 << depth))
    expectPixels(await readPng(png), 13, 7, (x, y) => [index(x, y), 255 - index(x, y), (index(x, y) * 3) % 256])
  }
  // Grey, with alpha and packed.
  expectPixels(await readPng(encodePng(5, 6, 4, 8, rows(5, 6, (x, y) => [x * 50 + y, 255]))), 5, 6, (x, y) => Array(3).fill(x * 50 + y))
  const bits = await readPng(encodePng(9, 2, 0, 1, packed(9, 2, 1, (x, y) => (x + y) % 2)))
  expectPixels(bits, 9, 2, (x, y) => Array(3).fill(((x + y) % 2) * 255))
  // Asking outside the image matches nothing.
  expect(bits.isDark(-1, 0)).toBe(false)
  expect(bits.is(9, 0, 0)).toBe(false)

  const whole = encodePng(4, 4, 2, 8, rows(4, 4, () => [1, 2, 3]))
  expect(await keyOf(() => readPng(whole.subarray(0, 40)))).toBe('ChartImageBadPng')
  const interlaced = whole.slice()
  interlaced[28] = 1
  expect(await keyOf(() => readPng(interlaced))).toBe('ChartImageInterlaced')
  const damaged = whole.slice()
  damaged.fill(0xff, 41, 50)
  expect(await keyOf(() => readPng(damaged))).toBe('ChartImageBadPng')
})
