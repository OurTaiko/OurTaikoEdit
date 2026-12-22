import { describe, expect, it } from 'vitest'
import { ENCODINGS, readText } from '@/app/encoding'

const bytes = (...values: number[]) => new Uint8Array(values)

describe('readText', () => {
  it('reads UTF-8 with and without a BOM', () => {
    expect(readText(new TextEncoder().encode('TITLE:夏'))).toEqual({ text: 'TITLE:夏', encoding: 'utf-8', converted: false })
    expect(readText(bytes(0xef, 0xbb, 0xbf, 0x41))).toEqual({ text: 'A', encoding: 'utf-8', converted: false })
  })
  it('falls back to Shift-JIS when it is not UTF-8', () => {
    // 太鼓
    expect(readText(bytes(0x91, 0xbe, 0x8c, 0xdb))).toEqual({ text: '太鼓', encoding: 'shift_jis', converted: true })
  })
  it('goes by a UTF-16 BOM', () => {
    expect(readText(bytes(0xff, 0xfe, 0x41, 0))).toEqual({ text: 'A', encoding: 'utf-16', converted: true })
    expect(readText(bytes(0xfe, 0xff, 0, 0x41))).toEqual({ text: 'A', encoding: 'utf-16be', converted: true })
  })
  it('reads again in the encoding asked for', () => {
    // 太鼓 in GB18030, and in Big5
    expect(readText(bytes(0xcc, 0xab, 0xb9, 0xc4), 'gb18030').text).toBe('太鼓')
    expect(readText(bytes(0xa4, 0xd3, 0xb9, 0xaa), 'big5').text).toBe('太鼓')
  })
  it('knows every encoding of the menu', () => {
    for (const encoding of ENCODINGS) expect(readText(bytes(0x41, 0), encoding).encoding).toBe(encoding)
  })
})
