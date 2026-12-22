// The bitmap font the chart renderer draws measure numbers, balloon counts and the BPM and HS
// labels with. Every glyph is 5 rows tall, of its own width, and drawn without smoothing, so the
// pixels of a label match these rows exactly. Rows are joined with "/".

export const GLYPH_HEIGHT = 5

const GLYPHS: Record<string, string> = {
  '####/#..#/#..#/#..#/####': '0',
  '.#./##./.#./.#./###': '1',
  '####/...#/####/#.../####': '2',
  '####/...#/.###/...#/####': '3',
  '..#./#.#./#.#./####/..#.': '4',
  '####/#.../####/...#/####': '5',
  '###./#.../####/#..#/####': '6',
  '####/#..#/...#/...#/...#': '7',
  '####/#..#/####/#..#/####': '8',
  '####/#..#/####/...#/.###': '9',
  '././././#': '.',
  '###./#..#/###./#..#/###.': 'B',
  '###./#..#/###./#.../#...': 'P',
  '#...#/##.##/#.#.#/#...#/#...#': 'M',
  '#..#/#..#/####/#..#/#..#': 'H',
  '.###/#.../.##./...#/###.': 'S',
}

export function glyph(rows: readonly string[]): string | null {
  return GLYPHS[rows.join('/')] ?? null
}
