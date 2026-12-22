// A long chart for trying the code editor: `lines` lines of measures, with commands between them.
export function longChart(lines: number, newline = '\n'): string {
  const out = ['TITLE:Long', 'BPM:180', 'WAVE:long.ogg', 'OFFSET:-1', '', 'COURSE:Oni', 'LEVEL:10', 'BALLOON:', '#START']
  const beats = ['1', '2', '0', '1', '0', '2', '3', '4', '1', '0']
  for (let i = 0; out.length < lines - 1; i++) {
    if (i % 16 === 8) out.push(`#SCROLL ${(1 + (i % 5) / 10).toFixed(1)}`)
    if (i % 64 === 32) out.push('#GOGOSTART')
    if (i % 64 === 48) out.push('#GOGOEND // the end of it')
    out.push(Array.from({ length: 16 }, (_, k) => beats[(i * 7 + k * 3) % 10]).join('') + ',')
  }
  return [...out, '#END', ''].join(newline)
}
