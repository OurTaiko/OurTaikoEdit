// TJAParser's `Runtime/TjaText.cs`: the editor features' words in Chinese and Japanese: the
// schema's summaries (hover, completion, signature help) and the phrases of hovers, completions,
// code actions and block summaries. Languages are named as `TjaDiagnostic.messageIn` takes them:
// `zh…`, `ja…`, anything else English.

import { BranchRoute, NoteKind } from 'otview/chart/chart'
import { parseInt } from 'otview/chart/number'
import { formatMessage, type ProblemArg } from 'otview/chart/problems'
import { COURSE_NAMES } from 'otview/chart/songInfo'
import { lowerInvariant } from 'otview/chart/text'
import type { TjaKeyword } from './tjaSchema'

export type TjaLanguageName = 'en' | 'zh' | 'ja'

export function languageOf(language: string | undefined): TjaLanguageName {
  const name = lowerInvariant(language ?? '')
  return name.startsWith('zh') ? 'zh' : name.startsWith('ja') ? 'ja' : 'en'
}

export function pick(language: string | undefined, en: string, zh: string, ja: string): string {
  const to = languageOf(language)
  return to === 'zh' ? zh : to === 'ja' ? ja : en
}

export function formatIn(language: string | undefined, en: string, zh: string, ja: string, ...args: ProblemArg[]): string {
  return formatMessage(pick(language, en, zh, ja), args)
}

// ---- The schema's summaries, by keyword.

const SUMMARIES: Readonly<Record<string, { zh: string; ja: string }>> = {
  '#START': { zh: '开始一个谱面块；双人谱面用 P1 或 P2 指定侧别。', ja: '譜面ブロックを始める。ダブル譜面では P1 か P2 で側を指定する。' },
  '#END': { zh: '结束谱面块。', ja: '譜面ブロックを終える。' },
  '#BPMCHANGE': { zh: '从这里改变 BPM。', ja: 'ここから BPM を変える。' },
  '#MEASURE': { zh: '从下一格起改变拍号。', ja: '次の位置から拍子を変える。' },
  '#SCROLL': { zh: '改变滚动速度；带 i 时是复数速度，虚部为纵向。', ja: 'スクロール速度を変える。i を付けると複素数で、虚部が縦方向。' },
  '#DELAY': { zh: '把位置后移若干秒，拍子不动。', ja: '拍を動かさずに位置を秒数だけ進める。' },
  '#GOGOSTART': { zh: '从这里开始 GOGO 时间。', ja: 'ここからゴーゴータイム。' },
  '#GOGOEND': { zh: '在这里结束 GOGO 时间。', ja: 'ここでゴーゴータイムを終える。' },
  '#BARLINEOFF': { zh: '从这里起隐藏小节线。', ja: 'ここから小節線を隠す。' },
  '#BARLINEON': { zh: '从这里起显示小节线。', ja: 'ここから小節線を表示する。' },
  '#SECTION': { zh: '在这里重置分歧的计数。', ja: 'ここで分岐の判定数をリセットする。' },
  '#BRANCHSTART': { zh: '开始分歧：条件，以及玄人与达人的门槛。', ja: '分岐を始める：条件と、玄人・達人のしきい値。' },
  '#N': { zh: '分歧的普通路线。', ja: '分岐の普通ルート。' },
  '#E': { zh: '分歧的玄人路线。', ja: '分岐の玄人ルート。' },
  '#M': { zh: '分歧的达人路线。', ja: '分岐の達人ルート。' },
  '#BRANCHEND': { zh: '结束分歧：之后又是共通音符。', ja: '分岐を終える：以降はまた共通の音符。' },
  '#LEVELHOLD': {
    zh: '固定路线：在路线里，选定之后固定；在别处，固定正在游玩的路线。',
    ja: 'ルートを固定する：ルート内では選ばれたあと、それ以外では演奏中のルート。',
  },
  '#NMSCROLL': { zh: '音符按自己的时刻、BPM 与 SCROLL 移动。', ja: '音符が自分の時刻・BPM・SCROLL で動く。' },
  '#BMSCROLL': { zh: '音符按共用的拍子时钟移动，忽略 SCROLL。', ja: '音符が共通の拍の時計で動き、SCROLL は無視する。' },
  '#HBSCROLL': { zh: '音符按共用的拍子时钟移动，再乘以 SCROLL。', ja: '音符が共通の拍の時計で動き、SCROLL を掛ける。' },
  '#JPOSSCROLL': {
    zh: '在 seconds 秒内把判定点移动 move 像素（按 1280 宽计）；direction 为 0 时反向。',
    ja: 'seconds 秒かけて判定枠を move ピクセル（幅 1280 基準）動かす。direction が 0 なら逆向き。',
  },
  '#SUDDEN': { zh: '音符在击打前 show 秒出现，前 move 秒开始移动。', ja: '音符が叩く show 秒前に現れ、move 秒前に動き出す。' },
  '#LANE_ALPHA': {
    zh: '在 ms 毫秒内把轨道背景变到 target% 的不透明度（负数：到此处为止）。',
    ja: 'ms ミリ秒かけてレーン背景を不透明度 target% にする（負の値：ここまでに）。',
  },
  TITLE: { zh: '曲名。', ja: '曲名。' },
  SUBTITLE: { zh: '副标题；-- 在选曲中隐藏，++ 显示。', ja: 'サブタイトル。-- で選曲画面に出さず、++ で出す。' },
  BPM: { zh: '开始时的 BPM。', ja: '最初の BPM。' },
  OFFSET: { zh: '从音频开头到谱面开头的秒数（负数：更晚）。', ja: '音源の始まりから譜面の始まりまでの秒数（負の値：遅く）。' },
  COURSE: { zh: '之后各块的难度。', ja: '以降のブロックの難易度。' },
  LEVEL: { zh: '这个难度的星级。', ja: 'その難易度の★の数。' },
  BALLOON: { zh: '依次是每个气球的打数（普通路线的列表）。', ja: '各風船の打数を順に（普通ルートのリスト）。' },
  BALLOONNOR: { zh: '普通路线上每个气球的打数。', ja: '普通ルートの各風船の打数。' },
  BALLOONEXP: { zh: '玄人路线上每个气球的打数。', ja: '玄人ルートの各風船の打数。' },
  BALLOONMAS: { zh: '达人路线上每个气球的打数。', ja: '達人ルートの各風船の打数。' },
  STYLE: { zh: 'Single 或 Double：这个难度是否为双人谱面。', ja: 'Single か Double：その難易度が 2 人用かどうか。' },
  GENRE: { zh: '歌曲的分类。', ja: '曲のジャンル。' },
  WAVE: { zh: '音频文件。', ja: '音源ファイル。' },
  BGMOVIE: { zh: '背景视频文件。', ja: '背景動画ファイル。' },
  PREIMAGE: { zh: '歌曲的曲绘图片文件，在选曲画面显示。', ja: '曲のジャケット画像ファイル。選曲画面に表示する。' },
  BGIMAGE: { zh: '背景图片文件，演奏时显示在后面。', ja: '背景画像ファイル。演奏中に後ろに表示する。' },
  MOVIEOFFSET: { zh: '视频比音频晚开始的秒数。', ja: '動画が音源より遅れて始まる秒数。' },
  LYRICS: { zh: '歌词文件（逗号分隔），时间从音频开头算。', ja: '歌詞ファイル（カンマ区切り）。時間は音源の始まりから。' },
  LYRICFILE: { zh: 'LYRICS 的另一个名字。', ja: 'LYRICS の別名。' },
  SCENEPRESET: {
    zh: '谱面指定的演奏背景的名字；游戏里没有这个名字时用平常的背景。',
    ja: '譜面が指定する演奏背景の名前。ゲームにその名前がなければいつもの背景。',
  },
  DEMOSTART: { zh: '选曲预览开始的位置。', ja: '選曲画面の試聴の開始位置。' },
  MAKER: { zh: '谱面作者。', ja: '譜面の作者。' },
}

export function summary(keyword: TjaKeyword, language: string | undefined): string {
  const to = languageOf(language)
  if (to === 'en') return keyword.summary
  const name = keyword.name
  const texts = Object.hasOwn(SUMMARIES, name) ? SUMMARIES[name] : undefined
  if (texts) return texts[to]
  if (name.startsWith('NOTESDESIGNER')) {
    const course = parseInt(name.slice(13))
    if (course !== undefined && course >= 0 && course < COURSE_NAMES.length) {
      return formatIn(language, '', '{0} 难度的谱面作者。', '{0} の譜面の作者。', COURSE_NAMES[course])
    }
  }
  if (name.startsWith('SUBTITLE')) return pick(language, keyword.summary, '某种语言的副标题。', 'ある言語でのサブタイトル。')
  if (name.startsWith('TITLE')) return pick(language, keyword.summary, '某种语言的曲名。', 'ある言語での曲名。')
  return keyword.summary
}

// ---- Notes and routes.

const NOTE_NAMES = new Map<NoteKind, readonly [en: string, zh: string, ja: string]>([
  [NoteKind.Don, ['Don', '咚', 'ドン']],
  [NoteKind.Ka, ['Ka', '咔', 'カッ']],
  [NoteKind.BigDon, ['Big don', '大咚', '大ドン']],
  [NoteKind.BigKa, ['Big ka', '大咔', '大カッ']],
  [NoteKind.Roll, ['Drumroll', '连打', '連打']],
  [NoteKind.BigRoll, ['Big drumroll', '大连打', '大連打']],
  [NoteKind.Balloon, ['Balloon', '气球', 'ふうせん']],
  [NoteKind.Kusudama, ['Kusudama', '彩球', 'くすだま']],
  [NoteKind.Mine, ['Mine', '地雷', '地雷']],
  [NoteKind.AdLib, ['Ad-Lib', 'Ad-Lib', 'アドリブ']],
  [NoteKind.Kadon, ['Kadon', '咔咚', 'カドン']],
])

export function noteName(kind: NoteKind, language?: string): string {
  const names = NOTE_NAMES.get(kind)
  return names ? pick(language, ...names) : String(kind)
}

export function routeName(route: BranchRoute, language?: string): string {
  switch (route) {
    case BranchRoute.Expert:
      return pick(language, 'Expert', '玄人', '玄人')
    case BranchRoute.Master:
      return pick(language, 'Master', '达人', '達人')
    default:
      return pick(language, 'Normal', '普通', '普通')
  }
}

// ---- Completion: what each note character and branch condition is.

const CHARACTER_KINDS: Readonly<Record<string, NoteKind>> = {
  '1': NoteKind.Don,
  '2': NoteKind.Ka,
  '3': NoteKind.BigDon,
  '4': NoteKind.BigKa,
  '5': NoteKind.Roll,
  '6': NoteKind.BigRoll,
  '7': NoteKind.Balloon,
  '9': NoteKind.Kusudama,
}

const CHARACTERS: Readonly<Record<string, readonly [en: string, zh: string, ja: string]>> = {
  '8': ['End of a roll', '连打的结尾', '連打の終わり'],
  '0': ['Blank', '空白', '空白'],
  A: [
    "Hand-in-hand big don: joins hands with the other player's at the same time (OpenTaiko)",
    '手拉手大咚：双人时与对方同一时刻的手拉手（OpenTaiko）',
    '手つなぎ大ドン：二人プレイで相手と同じタイミングなら手をつなぐ（OpenTaiko）',
  ],
  B: [
    "Hand-in-hand big ka: joins hands with the other player's at the same time (OpenTaiko)",
    '手拉手大咔：双人时与对方同一时刻的手拉手（OpenTaiko）',
    '手つなぎ大カッ：二人プレイで相手と同じタイミングなら手をつなぐ（OpenTaiko）',
  ],
  G: ['Kadon: don and ka together (OpenTaiko)', '咔咚：咚和咔同时打（OpenTaiko）', 'カドン：ドンとカッを同時に（OpenTaiko）'],
  C: ['Mine: not to be hit (OpenTaiko)', '地雷：不能打（OpenTaiko）', '地雷：叩いてはいけない（OpenTaiko）'],
  F: ['Ad-Lib: a hidden bonus note (OpenTaiko)', 'Ad-Lib：隐藏的加分音符（OpenTaiko）', 'アドリブ：隠しボーナス音符（OpenTaiko）'],
  ',': ['End of the measure', '小节结束', '小節の終わり'],
}

export function noteCharacter(note: string, language?: string): string {
  if (Object.hasOwn(CHARACTER_KINDS, note)) return noteName(CHARACTER_KINDS[note], language)
  return Object.hasOwn(CHARACTERS, note) ? pick(language, ...CHARACTERS[note]) : note
}

const CONDITIONS: Readonly<Record<string, readonly [en: string, zh: string, ja: string]>> = {
  p: ['Accuracy (%)', '精准率（%）', '精度（%）'],
  pp: ['Good judgements (%)', '良的比例（%）', '良の割合（%）'],
  jp: ['Good judgements (count)', '良的个数', '良の数'],
  d: ['Good judgements on big notes (count)', '大音符上良的个数', '大音符の良の数'],
  jg: ['OK judgements (count)', '可的个数', '可の数'],
  jb: ['Bad judgements (count)', '不可的个数', '不可の数'],
  r: ['Drumroll hits', '连打数', '連打数'],
  rb: ['Balloon hits', '气球打数', '風船の打数'],
  s: ['Score', '分数', 'スコア'],
}

export function conditionName(condition: string, language?: string): string {
  return Object.hasOwn(CONDITIONS, condition) ? pick(language, ...CONDITIONS[condition]) : condition
}

export function stars(language?: string): string {
  return pick(language, 'Stars', '星级', '★の数')
}

/** English ordinals; Chinese and Japanese count plainly. */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13
  const last = teen ? 0 : n % 10
  return `${n}${last === 1 ? 'st' : last === 2 ? 'nd' : last === 3 ? 'rd' : 'th'}`
}
