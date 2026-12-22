// TJAParser's `Runtime/TjaMessages.cs`: the diagnostics' messages in Chinese and Japanese, by
// code, with the English ones' {0}, {1}. What `parse` throws and `TaikoChart.warnings` stay in English.

import { formatMessage, type ProblemArg, type TjaDiagnosticKind } from 'otview/chart/problems'
import { languageOf } from './tjaText'

const MESSAGES: Readonly<Record<string, { zh: string; ja: string }>> = {
  TJA1001: { zh: 'TJA 谱面是空的。', ja: 'TJA 譜面が空です。' },
  TJA1002: { zh: '{1} 侧没有 {0} 难度的块（#START）。', ja: '{1} 側に {0} の譜面（#START）がありません。' },
  TJA1003: { zh: '读不出数字：{0}', ja: '数値を読めません：{0}' },
  TJA1004: { zh: 'BPM 必须是正的有限数。', ja: 'BPM は正の有限の数でなければなりません。' },
  TJA1005: { zh: '[ 没有闭合：{0}', ja: '[ が閉じていません：{0}' },
  TJA1006: { zh: '[ 前面没有音符：{0}', ja: '[ の前に音符がありません：{0}' },
  TJA1007: { zh: '分歧边界前的小节缺少逗号。', ja: '分岐の境目の前の小節にカンマがありません。' },
  TJA1008: { zh: '不支持的音符：{0}', ja: '対応していない音符：{0}' },
  TJA1009: { zh: '不是气球的音符上写了打数：{0}', ja: '風船でない音符に打数があります：{0}' },
  TJA1010: { zh: '气球打数无效：{0}', ja: '風船の打数が正しくありません：{0}' },
  TJA1011: { zh: '#BPMCHANGE 的值无效。', ja: '#BPMCHANGE の値が正しくありません。' },
  TJA1012: { zh: '#MEASURE 应写作 a/b：{0}', ja: '#MEASURE は a/b で書きます：{0}' },
  TJA1013: { zh: '#MEASURE 的值无效。', ja: '#MEASURE の値が正しくありません。' },
  TJA1014: { zh: '#BRANCHEND 前没有 #BRANCHSTART。', ja: '#BRANCHSTART のない #BRANCHEND です。' },
  TJA1015: { zh: '路线标记（#N/#E/#M）不在分歧里。', ja: '分岐の外にルート指定（#N/#E/#M）があります。' },
  TJA1016: { zh: '分歧路线写了两次：{0}', ja: '分岐ルートが二度書かれています：{0}' },
  TJA1017: {
    zh: '分歧前打开的长音符在路线里结束（第 {0} 小节）：请在 #BRANCHSTART 之前或分歧之后结束它。',
    ja: '分岐の前に始まった長音符がルートの中で終わっています（{0} 小節目）：#BRANCHSTART の前か分岐の後で終えてください。',
  },
  TJA2001: { zh: '缺少 #END', ja: '#END がありません' },
  TJA2002: { zh: '读不出的气球打数列表：{0}', ja: '読めない風船の打数：{0}' },
  TJA2003: { zh: '最后一个小节没有逗号', ja: '最後の小節にカンマがありません' },
  TJA2004: { zh: '未结束的连打由 #END 结束', ja: '終わっていない連打を #END で終えました' },
  TJA2006: { zh: '分歧 {0} 没有 #N：普通路线为空', ja: '分岐 {0} に #N がありません：普通ルートは空です' },
  TJA2007: { zh: '读不出的分歧条件：#BRANCHSTART {0}', ja: '読めない分岐条件：#BRANCHSTART {0}' },
  TJA2008: {
    zh: '#BRANCHSTART 与第一个 #N/#E/#M 之间的音符是共通的，会与各路线重叠（第 {0} 小节）',
    ja: '#BRANCHSTART と最初の #N/#E/#M の間の音符は共通で、各ルートと重なります（{0} 小節目）',
  },
  TJA2009: { zh: '未知指令：{0}', ja: '不明な命令：{0}' },
  TJA2010: { zh: '参数读不出，已忽略：{0}', ja: '引数を読めないため無視しました：{0}' },
  TJA2011: { zh: '路线中的 #LANE_ALPHA 在分歧 {0} 判定之前开始：{1}', ja: 'ルート内の #LANE_ALPHA が分岐 {0} の判定より前に始まります：{1}' },
  TJA2012: { zh: '没有可结束的连打，8 当作空白（第 {0} 小节）', ja: '終える連打がない 8 は空白として扱います（{0} 小節目）' },
  TJA2013: { zh: '连打中的连打开头当作空白（第 {0} 小节）', ja: '連打中の連打の始まりは空白として扱います（{0} 小節目）' },
  TJA2014: { zh: '未结束的连打被种类 {0} 的音符结束（第 {1} 小节）', ja: '終わっていない連打を種類 {0} の音符で終えました（{1} 小節目）' },
  TJA2015: { zh: '未使用的音符 E 当作空白（第 {0} 小节）', ja: '未使用の音符 E は空白として扱います（{0} 小節目）' },
  TJA2016: { zh: '{0} 里没有这个气球的打数，按 5 打（第 {1} 小节）', ja: '{0} にこの風船の打数がないため 5 打とします（{1} 小節目）' },
  TJA3001: { zh: '不支持的 COURSE「{0}」：整个文件会被拒收。', ja: '対応していない COURSE「{0}」：ファイル全体が受け付けられません。' },
  TJA3002: { zh: '{0}/{1} 写了两次：整个文件会被拒收。', ja: '{0}/{1} が二度書かれています：ファイル全体が受け付けられません。' },
  TJA3003: {
    zh: '#START 后只能是 P1 或 P2，不能是「{0}」：整个文件会被拒收。',
    ja: '#START の後は P1 か P2 で、「{0}」は使えません：ファイル全体が受け付けられません。',
  },
  TJA3004: { zh: 'LEVEL 为 {0}：不在 1 到 10 之间。', ja: 'LEVEL が {0} です：1〜10 ではありません。' },
  TJA3005: { zh: '是不是要写 {0}？', ja: '{0} のことですか？' },
  TJA3006: { zh: '这个小节 {0} 格，即 1/{1} 音符：不是 2 与 3 的组合。', ja: 'この小節は {0} 個で 1/{1} 音符になります：2 と 3 の組み合わせではありません。' },
  TJA3007: { zh: '分歧 {0} 的各路线结束时刻不同（{1}）。', ja: '分岐 {0} の各ルートの終わる時刻が違います（{1}）。' },
}

/** `zh…` and `ja…` (as LSP's locale gives them, `zh-cn`, `ja`); anything else is English. */
export function format(kind: TjaDiagnosticKind, language: string | undefined, args: readonly ProblemArg[]): string {
  const to = languageOf(language)
  const texts = MESSAGES[kind.code]
  if (to === 'en' || texts === undefined) return kind.message(args)
  // A missing LEVEL is said, not shown as "missing".
  if (kind.code === 'TJA3004' && args[0] === 'missing') return to === 'zh' ? '缺少 LEVEL。' : 'LEVEL がありません。'
  return formatMessage(texts[to], args)
}

/** The Chinese and Japanese of a code, if it has them. */
export function messagesOf(code: string): { zh: string; ja: string } | undefined {
  return MESSAGES[code]
}
