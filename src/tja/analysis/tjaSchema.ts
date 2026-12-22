// TJAParser's `Runtime/TjaSchema.cs`: every command and header the library reads, in one table
// for an editor's completion and hover, and the specification's command list.

import { COURSE_NAMES } from 'otview/chart/songInfo'
import { upperInvariant } from 'otview/chart/text'
import { summary } from './tjaText'

/** Where a command or header may be written (flags). */
export const TjaScope = {
  /** A KEY:VALUE line outside a block. */
  Header: 1,
  /** A command line outside a block (#START, or a scroll mode before a course's #START). */
  Outside: 2,
  /** A line inside #START … #END. */
  Body: 4,
} as const

/**
 * Where it comes from: `tja` TaikoJiro's TJA, `openTaiko` OpenTaiko (and the TJAPlayer line
 * before it), `ourTaiko` this library.
 */
export type TjaOrigin = 'tja' | 'openTaiko' | 'ourTaiko'

/**
 * `number` as `tjaNumber` reads it; `ratio` is `a/b`; `complex` a real or, with i, a complex
 * number (SCROLL); `choice` one of `values`; `integerList` comma-separated whole numbers.
 */
export type TjaValueType = 'number' | 'integer' | 'ratio' | 'complex' | 'choice' | 'integerList' | 'text'

/**
 * What becomes of a value that does not read: `none` nothing is read from it, `failsBlock` the
 * block fails, `dropped` it is dropped with a warning and what was in force stays, `default` it
 * is taken as a default.
 */
export type TjaOnError = 'none' | 'failsBlock' | 'dropped' | 'default'

export type TjaParameter = {
  readonly name: string
  readonly type: TjaValueType
  readonly optional: boolean
  readonly unit: string | undefined
  readonly values: readonly string[]
}

/**
 * One command (#NAME) or header (NAME:) of a file. `section` is where the specification
 * (Documentation~/TJA-Specification.md) describes it; `summary` is a line for an editor's hover.
 */
export type TjaKeyword = {
  readonly name: string
  readonly scope: number
  readonly origin: TjaOrigin
  /** Whether it can change what is played, and so the content hash. */
  readonly inHash: boolean
  readonly onError: TjaOnError
  readonly section: string
  readonly summary: string
  readonly parameters: readonly TjaParameter[]
  readonly isCommand: boolean
}

function p(name: string, type: TjaValueType, more: { optional?: boolean; unit?: string; values?: readonly string[] } = {}): TjaParameter {
  return { name, type, optional: more.optional ?? false, unit: more.unit, values: more.values ?? [] }
}

function keyword(
  name: string,
  scope: number,
  origin: TjaOrigin,
  inHash: boolean,
  onError: TjaOnError,
  section: string,
  summary: string,
  ...parameters: TjaParameter[]
): TjaKeyword {
  return { name, scope, origin, inHash, onError, section, summary, parameters, isCommand: name.startsWith('#') }
}

/** `summary` in a language (`zh…`, `ja…`; anything else is English; C# `TjaKeyword.SummaryIn`). */
export function summaryIn(keyword: TjaKeyword, language?: string): string {
  return summary(keyword, language)
}

export const TJA_COMMANDS: readonly TjaKeyword[] = [
  keyword(
    '#START',
    TjaScope.Outside,
    'tja',
    false,
    'none',
    '3.2',
    'Starts a chart block; P1 or P2 for a side of a double chart.',
    p('player', 'choice', { optional: true, values: ['P1', 'P2'] }),
  ),
  keyword('#END', TjaScope.Body, 'tja', false, 'none', '1.5', 'Ends the chart block.'),
  keyword('#BPMCHANGE', TjaScope.Body, 'tja', true, 'failsBlock', '6.1', 'Changes the BPM from here.', p('bpm', 'number', { unit: 'BPM' })),
  keyword('#MEASURE', TjaScope.Body, 'tja', true, 'failsBlock', '6.2', 'Changes the time signature from the next slot.', p('a/b', 'ratio')),
  keyword(
    '#SCROLL',
    TjaScope.Body,
    'tja',
    true,
    'dropped',
    '6.3',
    'Changes the scroll speed; with i, a complex speed whose imaginary part is vertical.',
    p('speed', 'complex'),
  ),
  keyword(
    '#DELAY',
    TjaScope.Body,
    'tja',
    true,
    'dropped',
    '6.4',
    'Moves the cursor on by seconds without moving the beat.',
    p('seconds', 'number', { unit: 's' }),
  ),
  keyword('#GOGOSTART', TjaScope.Body, 'tja', true, 'none', '6.5', 'Starts GOGO time here.'),
  keyword('#GOGOEND', TjaScope.Body, 'tja', true, 'none', '6.5', 'Ends GOGO time here.'),
  keyword('#BARLINEOFF', TjaScope.Body, 'tja', true, 'none', '6.6', 'Hides the bar lines from here.'),
  keyword('#BARLINEON', TjaScope.Body, 'tja', true, 'none', '6.6', 'Shows the bar lines from here.'),
  keyword('#SECTION', TjaScope.Body, 'tja', true, 'none', '6.7', 'Resets the branch counts here.'),
  keyword(
    '#BRANCHSTART',
    TjaScope.Body,
    'tja',
    true,
    'dropped',
    '8.2',
    'Starts a branch: its condition and the thresholds for Expert and Master.',
    p('type', 'choice', { values: ['p', 'pp', 'jp', 'd', 'jg', 'jb', 'r', 'rb', 's'] }),
    p('expert', 'number'),
    p('master', 'number'),
    p('range', 'choice', { optional: true, values: ['l', 'm'] }),
  ),
  keyword('#N', TjaScope.Body, 'tja', true, 'failsBlock', '8.1', 'The Normal route of the branch.'),
  keyword('#E', TjaScope.Body, 'tja', true, 'failsBlock', '8.1', 'The Expert route of the branch.'),
  keyword('#M', TjaScope.Body, 'tja', true, 'failsBlock', '8.1', 'The Master route of the branch.'),
  keyword('#BRANCHEND', TjaScope.Body, 'tja', true, 'failsBlock', '8.1', 'Ends the branch: common notes again.'),
  keyword('#LEVELHOLD', TjaScope.Body, 'tja', true, 'none', '6.9', 'Keeps the route: in a route, once it is chosen; elsewhere, the route being played.'),
  keyword('#NMSCROLL', TjaScope.Outside | TjaScope.Body, 'openTaiko', true, 'none', '6.10', 'Notes move by their own time, BPM and SCROLL.'),
  keyword('#BMSCROLL', TjaScope.Outside | TjaScope.Body, 'openTaiko', true, 'none', '6.10', 'Notes move by the shared beat clock, SCROLL ignored.'),
  keyword('#HBSCROLL', TjaScope.Outside | TjaScope.Body, 'openTaiko', true, 'none', '6.10', 'Notes move by the shared beat clock, times SCROLL.'),
  keyword(
    '#JPOSSCROLL',
    TjaScope.Body,
    'openTaiko',
    true,
    'dropped',
    '6.11',
    'Moves the judge by move pixels (1280 wide) over seconds; direction 0 turns it around.',
    p('seconds', 'number', { unit: 's' }),
    p('move', 'complex', { unit: 'px' }),
    p('direction', 'integer', { optional: true }),
  ),
  keyword(
    '#SUDDEN',
    TjaScope.Body,
    'openTaiko',
    true,
    'dropped',
    '6.12',
    'Notes appear show seconds and start to move move seconds before they are hit.',
    p('show', 'number', { unit: 's' }),
    p('move', 'number', { unit: 's' }),
  ),
  keyword(
    '#LANE_ALPHA',
    TjaScope.Body,
    'ourTaiko',
    false,
    'dropped',
    '6.13',
    'Fades the lane background to target percent opacity, over ms (negative: up to here).',
    p('target', 'number', { unit: '%' }),
    p('ms', 'number', { optional: true, unit: 'ms' }),
  ),
]

const LOCALES = ['EN', 'JA', 'JP', 'KO', 'ZH', 'CN', 'ZH_CN', 'ZH-CN', 'TW', 'ZH_TW', 'ZH-TW'] as const

export const TJA_HEADERS: readonly TjaKeyword[] = [
  keyword('TITLE', TjaScope.Header, 'tja', false, 'none', '2.2', "The song's title.", p('title', 'text')),
  keyword('SUBTITLE', TjaScope.Header, 'tja', false, 'none', '2.2', 'The subtitle; -- hides it in song select, ++ shows it.', p('subtitle', 'text')),
  keyword('BPM', TjaScope.Header, 'tja', true, 'failsBlock', '2.2', 'The BPM at the start.', p('bpm', 'number', { unit: 'BPM' })),
  keyword(
    'OFFSET',
    TjaScope.Header,
    'tja',
    true,
    'failsBlock',
    '2.2',
    "Seconds from the audio's start to the chart's (negative: later).",
    p('seconds', 'number', { unit: 's' }),
  ),
  keyword(
    'COURSE',
    TjaScope.Header,
    'tja',
    false,
    'none',
    '3.1',
    'The difficulty of the blocks that follow.',
    p('course', 'choice', { values: ['Easy', 'Normal', 'Hard', 'Oni', 'Edit', 'Ura', '0', '1', '2', '3', '4'] }),
  ),
  keyword('LEVEL', TjaScope.Header, 'tja', false, 'failsBlock', '2.2', "The course's stars.", p('stars', 'integer')),
  keyword('BALLOON', TjaScope.Header, 'tja', true, 'dropped', '7.1', "Hits of each balloon in turn (the Normal route's list).", p('hits', 'integerList')),
  keyword('BALLOONNOR', TjaScope.Header, 'openTaiko', true, 'dropped', '7.1', 'Hits of each balloon on the Normal route.', p('hits', 'integerList')),
  keyword('BALLOONEXP', TjaScope.Header, 'openTaiko', true, 'dropped', '7.1', 'Hits of each balloon on the Expert route.', p('hits', 'integerList')),
  keyword('BALLOONMAS', TjaScope.Header, 'openTaiko', true, 'dropped', '7.1', 'Hits of each balloon on the Master route.', p('hits', 'integerList')),
  keyword(
    'STYLE',
    TjaScope.Header,
    'tja',
    false,
    'none',
    '2.2',
    'Single or Double: whether the course is written for two players.',
    p('style', 'choice', { values: ['Single', 'Double'] }),
  ),
  keyword('GENRE', TjaScope.Header, 'tja', false, 'none', '2.2', "The song's genre.", p('genre', 'text')),
  keyword('WAVE', TjaScope.Header, 'tja', false, 'none', '2.2', 'The audio file.', p('file', 'text')),
  keyword('BGMOVIE', TjaScope.Header, 'tja', false, 'none', '2.2', 'The background movie file.', p('file', 'text')),
  keyword('PREIMAGE', TjaScope.Header, 'openTaiko', false, 'none', '2.2', "The song's jacket picture file, shown on song select.", p('file', 'text')),
  keyword('BGIMAGE', TjaScope.Header, 'openTaiko', false, 'none', '2.2', 'The background picture file, shown behind the play.', p('file', 'text')),
  keyword('MOVIEOFFSET', TjaScope.Header, 'tja', false, 'default', '2.2', 'Seconds the movie starts after the audio.', p('seconds', 'number', { unit: 's' })),
  keyword('LYRICS', TjaScope.Header, 'openTaiko', false, 'none', '2.2', "The lyric files (comma-separated), timed from the audio's start.", p('files', 'text')),
  keyword('LYRICFILE', TjaScope.Header, 'openTaiko', false, 'none', '2.2', 'Another name for LYRICS.', p('files', 'text')),
  keyword(
    'SCENEPRESET',
    TjaScope.Header,
    'openTaiko',
    false,
    'none',
    '2.2',
    'The play backdrop the chart asks for, by name; a game that has none by that name plays its usual one.',
    p('name', 'text'),
  ),
  keyword('DEMOSTART', TjaScope.Header, 'tja', false, 'default', '2.2', "Where song select's preview starts.", p('seconds', 'number', { unit: 's' })),
  keyword('MAKER', TjaScope.Header, 'openTaiko', false, 'none', '2.2', "The chart's author.", p('name', 'text')),
  ...COURSE_NAMES.map((course, i) =>
    keyword(`NOTESDESIGNER${i}`, TjaScope.Header, 'openTaiko', false, 'none', '2.2', `The author of the ${course} course.`, p('name', 'text')),
  ),
  ...LOCALES.flatMap((locale) => [
    keyword(`TITLE${locale}`, TjaScope.Header, 'openTaiko', false, 'none', '2.2', 'The title in a language.', p('title', 'text')),
    keyword(`SUBTITLE${locale}`, TjaScope.Header, 'openTaiko', false, 'none', '2.2', 'The subtitle in a language.', p('subtitle', 'text')),
  ]),
]

const BY_NAME: ReadonlyMap<string, TjaKeyword> = new Map([...TJA_COMMANDS, ...TJA_HEADERS].map((k) => [k.name, k]))

/** A command (#NAME, any case) or header key (NAME, any case). */
export function findKeyword(name: string): TjaKeyword | undefined {
  return BY_NAME.get(upperInvariant(name))
}
