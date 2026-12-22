// TJAParser's `Runtime/TjaHover.cs`: what a hover over a position shows: Markdown for the editor,
// and what it is about.

import { ScrollMode, isBalloon, isLong, type ChartNote } from 'otview/chart/chart'
import { lowerInvariant } from 'otview/chart/text'
import { TextSpan } from 'otview/chart/textSpan'
import { formatDecimals } from './numberFormat'
import type { ChartMeasure, TjaAnalysis } from './tjaAnalysis'
import type { TjaDocument } from './tjaDocument'
import { findKeyword, summaryIn, type TjaKeyword } from './tjaSchema'
import { TjaSyntaxKind, tokenIndexAt, type TjaSyntaxToken } from './tjaSyntax'
import { formatIn, languageOf, noteName, ordinal, pick, routeName } from './tjaText'

export type TjaHoverInfo = {
  readonly span: TextSpan
  readonly markdown: string
  /** A note (`tail`: its end, an 8), with where it is in its measure. */
  readonly note?: ChartNote
  readonly tail?: boolean
  readonly measure?: ChartMeasure
  readonly slot?: number
  /** A balloon's count: from a list (`balloonList`'s `balloonIndex`-th) or written on it (`inline`). */
  readonly balloonList?: string
  readonly balloonIndex?: number
  readonly inline?: boolean
  /** A command or header. */
  readonly keyword?: TjaKeyword
}

/** The frames of `ChartNote.moji`, by number. */
const MOJI = ['ドン', 'ド', 'コ', 'カッ', 'カ', 'ドン(大)', 'カッ(大)', '連打ー', '連打(大)ー', 'ふうせん', 'ーっ!!', 'くすだま', 'カドン'] as const
const SCROLL_MODES = Object.keys(ScrollMode)

/** Markdown in a language (`zh…`, `ja…`; anything else is English). */
export function at(document: TjaDocument, offset: number, language?: string): TjaHoverInfo | undefined {
  const block = document.blockAt(offset)
  if (block && document.lines.line(offset) !== block.line) {
    const analysis = document.analyze(block.course, block.side)
    const found = analysis.chart && analysis.sourceMap.noteAt(offset)
    if (found) return found.tail ? tailInfo(analysis, found.note, offset, language) : noteInfo(analysis, found.note, language)
  }
  return keywordInfo(document, offset, language)
}

function tailInfo(analysis: TjaAnalysis, note: ChartNote, offset: number, language: string | undefined): TjaHoverInfo {
  const end = analysis.sourceMap.tailSpanOf(note)
  const span = end?.contains(offset) ? end : new TextSpan(offset, 1)
  const name = noteName(note.kind, language)
  const markdown =
    formatIn(language, '**End of the {0}**', '**{0}的结尾**', '**{0}の終わり**', languageOf(language) === 'en' ? lowerInvariant(name) : name) +
    '\n\n' +
    formatIn(
      language,
      'From {0} to {1} ({2})',
      '从 {0} 到 {1}（{2}）',
      '{0} から {1}（{2}）',
      seconds(note.time, language),
      seconds(note.endTime, language),
      seconds(note.endTime - note.time, language),
    ) +
    '\n'
  return { span, note, tail: true, markdown }
}

function noteInfo(analysis: TjaAnalysis, note: ChartNote, language: string | undefined): TjaHoverInfo {
  const head = analysis.sourceMap.spanOf(note) ?? new TextSpan(0, 0)
  // Its measure and slot, from what the parser was reading there.
  const measure = analysis.measures.find((m) => m.span.contains(head.start))
  const state = analysis.stateAt(head.start)
  const slot = state?.slot ?? 0
  let text = `**${noteName(note.kind, language)}**`
  if (note.moji >= 0 && note.moji < MOJI.length) text += ` ${MOJI[note.moji]}`
  text += '\n\n' + formatIn(language, 'Time {0}', '时刻 {0}', '時刻 {0}', seconds(note.time, language))
  if (isLong(note)) text += formatIn(language, ' to {0}', ' 到 {0}', ' 〜 {0}', seconds(note.endTime, language))
  text += '  \n'
  if (measure) {
    text +=
      formatIn(
        language,
        'Measure {0}, slot {1} of {2} (beat {3})',
        '第 {0} 小节，{2} 格中的第 {1} 格（第 {3} 拍）',
        '{0} 小節目、{2} 個中 {1} 個目（{3} 拍）',
        measure.playedIndex + 1,
        slot + 1,
        measure.slots,
        decimal(note.beat),
      ) + '  \n'
  }
  text += `${pick(language, 'Speed ', '速度 ', '速さ ')}${decimal(note.bpm)} BPM × ${decimal(note.scrollX)}`
  if (note.scrollY !== 0) text += ` ${note.scrollY > 0 ? '+ ' : '− '}${decimal(Math.abs(note.scrollY))}i`
  if (note.scrollMode !== ScrollMode.Normal) text += ` (${SCROLL_MODES[note.scrollMode]})`
  text += '  \n'
  let inline = false
  if (isBalloon(note)) {
    inline = analysis.text.slice(head.start, head.end).includes('[')
    text += formatIn(language, '{0} hits', '{0} 打', '{0} 打', note.balloonHits)
    if (inline) {
      text += pick(language, ', written on it', '，写在音符上', '、音符に書かれている')
    } else if (state) {
      const n = state.balloonIndex + 1
      text += state.balloonListed
        ? formatIn(language, ', the {0} of {1}', '，{1} 的第 {2} 个', '、{1} の {2} 番目', ordinal(n), state.balloonList, n)
        : formatIn(language, ': {1} has no {0} count', '：{1} 没有第 {2} 个打数', '：{1} に {2} 番目の打数がない', ordinal(n), state.balloonList, n)
    }
    text += '  \n'
  }
  if (note.branchId >= 0) {
    text += formatIn(language, 'Branch {0}, {1} route', '分歧 {0}，{1}路线', '分岐 {0}、{1}ルート', note.branchId, routeName(note.route, language)) + '\n'
  }
  const listed = isBalloon(note) && !inline ? state : undefined
  return { span: head, note, tail: false, measure, slot, inline, balloonList: listed?.balloonList, balloonIndex: listed?.balloonIndex, markdown: text }
}

/** A command or header: what the schema says of it. On its argument or value too. */
function keywordInfo(document: TjaDocument, offset: number, language: string | undefined): TjaHoverInfo | undefined {
  const tokens = document.syntax
  const lineStart = document.lines.lineStart(document.lines.line(offset))
  let on: TjaSyntaxToken | undefined
  let named: TjaSyntaxToken | undefined
  for (let i = tokenIndexAt(tokens, lineStart); i < tokens.length && tokens[i].span.start <= offset; i++) {
    const token = tokens[i]
    if (token.kind === TjaSyntaxKind.Command || token.kind === TjaSyntaxKind.HeaderKey) named = token
    if (token.span.contains(offset)) on = token
  }
  if (!on || !named) return undefined
  switch (on.kind) {
    case TjaSyntaxKind.Command:
    case TjaSyntaxKind.HeaderKey:
    case TjaSyntaxKind.Argument:
    case TjaSyntaxKind.HeaderValue:
    case TjaSyntaxKind.Colon:
      break
    default:
      return undefined
  }
  const keyword = findKeyword(document.text.slice(named.span.start, named.span.end))
  if (!keyword) return undefined
  const origin =
    keyword.origin === 'tja'
      ? 'TJA'
      : keyword.origin === 'openTaiko'
        ? 'OpenTaiko'
        : pick(language, 'OurTaiko (not in OpenTaiko)', 'OurTaiko（OpenTaiko 中没有）', 'OurTaiko（OpenTaiko にはない）')
  const hash = keyword.inHash
    ? pick(language, ' · changes what is played', ' · 会改变游玩内容', ' · 演奏内容が変わる')
    : pick(language, ' · does not change what is played', ' · 不改变游玩内容', ' · 演奏内容は変わらない')
  const section = pick(language, ' · specification §', ' · 规范 §', ' · 仕様 §') + keyword.section
  const markdown = '```tja\n' + signature(keyword) + '\n```\n\n' + summaryIn(keyword, language) + '\n\n' + origin + hash + section
  return { span: on.span, keyword, markdown }
}

/** `#NAME <a> [b]` or `NAME:<value>`. */
export function signature(keyword: TjaKeyword): string {
  let text = keyword.name
  if (!keyword.isCommand) text += ':'
  // #BRANCHSTART's parameters are parted by commas, any other command's by spaces.
  const separator = keyword.name === '#BRANCHSTART' ? ', ' : ' '
  keyword.parameters.forEach((p, i) => {
    if (i > 0) text += separator
    else if (keyword.isCommand) text += ' '
    const name = p.values.length > 0 && p.values.length <= 4 ? p.values.join('|') : p.name
    text += p.optional ? `[${name}]` : `<${name}>`
  })
  return text
}

function seconds(value: number, language: string | undefined): string {
  return formatDecimals(value, 0, 6) + pick(language, ' s', ' 秒', ' 秒')
}

function decimal(value: number): string {
  return formatDecimals(value, 0, 3)
}
