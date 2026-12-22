// A chart's text and the encoding it was read in (the old ChartFile.cs). Charts are read in
// whatever they were written in, but always saved as UTF-8 without a BOM: the game and the site
// read UTF-8 only.

export type ReadText = {
  text: string
  /** One of ENCODINGS. */
  encoding: string
  /** Saving changes the file's encoding (a UTF-8 BOM being dropped does not count). */
  converted: boolean
}

/** TJA files come from Japanese, Chinese and Korean players as well as in UTF-8 and UTF-16. */
export const ENCODINGS = ['utf-8', 'shift_jis', 'gb18030', 'big5', 'euc-kr', 'utf-16', 'utf-16be'] as const

const labels: Record<string, string> = { 'utf-16': 'utf-16le' }

/** "SHIFT_JIS", as the status bar and the menu say it. */
export function encodingName(encoding: string): string {
  return encoding.toUpperCase()
}

/** With an encoding, in that one; otherwise a BOM decides, then strict UTF-8, then Shift-JIS (the TJA tradition). */
export function readText(bytes: Uint8Array, encoding?: string): ReadText {
  if (encoding === undefined) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16'
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be'
    else {
      const text = strictUtf8(bytes)
      if (text !== null) return { text, encoding: 'utf-8', converted: false }
      encoding = 'shift_jis'
    }
  }
  const name = encoding.toLowerCase()
  // A decoder leaves out a BOM of its own encoding, and only that one.
  const text = new TextDecoder(labels[name] ?? name).decode(bytes)
  return { text, encoding: name, converted: name !== 'utf-8' }
}

function strictUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}
