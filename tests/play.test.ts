// The chart played by hand: its judging (over the game's rules), and how a play is begun, pressed,
// left to itself, begun again and ended.

import type { OutsidePlay, PlayerState } from 'otview'
import { BranchRoute, parse } from 'otview/chart'
import { Judgment } from 'otview/play'
import { describe, expect, it } from 'vitest'
import { LivePlay, type LiveOptions, type LivePlayer } from '@/play/live'
import { LiveSession } from '@/play/session'

/** 120 BPM: a measure is two seconds; notes on every half second from 0. */
const chart = (body: string) => parse(`TITLE:t\nBPM:120\nOFFSET:0\nCOURSE:Oni\nLEVEL:5\n#START\n${body}\n#END\n`, 'Oni')
const plain = chart('1111,\n1212,\n1111,\n1111,')
const branched = chart(
  ['1111,', '#BRANCHSTART p,50,90', '#N', '1000,', '#E', '1010,', '#M', '1111,', '#BRANCHSTART p,50,90', '#N', '1000,', '#E', '1010,', '#M', '1111,', '#BRANCHEND', '1111,'].join('\n'),
)
const played = (from: number | null, { of = plain, auto = false, before = BranchRoute.Normal as BranchRoute } = {}) =>
  new LiveSession(of, { from, before, auto, rate: 1 }, from === null ? -2 : from - 2)

describe('a live session', () => {
  it('judges presses at their own times, a little before the frame that was drawn', () => {
    const live = played(null)
    live.advance(0.51)
    expect(live.press(false, 0.505)).toMatchObject([{ note: 1, judgment: Judgment.Good, offsetMs: expect.closeTo(5, 6) as number }])
    live.advance(0.96)
    expect(live.press(false, 0.95)).toMatchObject([{ note: 2, judgment: Judgment.Ok }])
    expect(live.reached).toBe(0.96)
    live.advance(20)
    expect(live.session).toMatchObject({ good: 1, ok: 1, bad: 14 })
  })

  it('passes over what is before the place it starts from', () => {
    const live = played(4)
    live.advance(3.99)
    expect(live.session.bad).toBe(0)
    live.advance(4)
    expect(live.press(false, 4)).toMatchObject([{ note: 8, judgment: Judgment.Good }])
  })

  it('has the branches before that on the route given, and judges the later ones', () => {
    const live = played(3.9, { of: branched, auto: true, before: BranchRoute.Master })
    live.advance(3.9)
    expect(live.session.currentBranch).toBe(BranchRoute.Master)
    // Nothing pressed until the second branch is decided: the lowest route.
    const alone = played(1.9, { of: branched, before: BranchRoute.Master })
    alone.advance(9)
    expect(alone.session.currentBranch).toBe(BranchRoute.Normal)
  })

  it('can be left to itself and taken back, and made again as far as it is', () => {
    const live = played(null)
    live.advance(0.6)
    live.press(false, 0.6)
    live.setAuto(true)
    expect(live.press(false, 0.7)).toEqual([])
    live.advance(3.1)
    live.setAuto(false)
    live.press(true, 3.5)
    const again = live.again()
    for (const session of [live.session, again]) expect(session).toMatchObject({ good: 6, ok: 0, bad: 2, combo: 6, score: live.session.score })
    // (Another play of its own: running one on leaves the other.)
    again.advance(20, true)
    expect(live.session.good).toBe(6)
  })
})

/** A player whose clock is moved by hand. */
type Stage = { -readonly [key in keyof LivePlayer]: LivePlayer[key] } & { now: Pick<PlayerState, 'rate' | 'playing' | 'result'>; pressed: number[]; amended: number }

function stage(refuses = false): Stage {
  const player: Stage = {
    begin: -2,
    time: 7,
    outside: null,
    now: { rate: 1, playing: false, result: null },
    pressed: [],
    amended: 0,
    get state() {
      return player.now as PlayerState
    },
    showPlay(play: OutsidePlay | null, time: number) {
      if (refuses) return false
      player.outside = play
      player.time = time
      player.now = { ...player.now, playing: false, result: null }
      return true
    },
    showPress: (_: unknown, judged: readonly unknown[]) => void player.pressed.push(judged.length),
    amendPlay(change: () => void) {
      player.amended += 1
      change()
    },
    timeAt: (stamp: number) => stamp,
    start: async () => void (player.now = { ...player.now, playing: true }),
  }
  return player
}
const begin = (player: LivePlayer, options: Partial<LiveOptions> = {}) => LivePlay.begin(player, plain, { from: null, auto: false, route: -1, ...options })
const don = { ka: false, right: false }

describe('a live play', () => {
  it('begins two seconds before the place asked for, and is pressed while it runs', () => {
    const player = stage()
    const live = begin(player, { from: 4 })
    expect(player).toMatchObject({ time: 2, now: { playing: true } })
    expect(live?.hit(don, 4)).toBe(true)
    expect(player.pressed).toEqual([1])
    player.now = { ...player.now, playing: false }
    expect(live?.hit(don, 4.5)).toBe(false)
  })

  it('is not there when the player has nothing to play', () => {
    expect(begin(stage(true))).toBe(null)
  })

  it('takes no press once its result is there, until it is begun again', () => {
    const player = stage()
    const live = begin(player)
    player.now = { ...player.now, result: {} as PlayerState['result'] }
    expect(live?.hit(don, 0)).toBe(false)
    live?.restart()
    expect(player.time).toBe(-2)
    expect(live?.hit(don, 0)).toBe(true)
  })

  it('is left to itself through the player, and stays so when it is begun again', () => {
    const player = stage()
    const live = begin(player)
    live?.setAuto(true)
    live?.setAuto(true)
    expect(player.amended).toBe(1)
    expect(live?.hit(don, 0)).toBe(false)
    live?.restart()
    expect(live?.auto).toBe(true)
  })

  it('goes back to where the chart stood, and does nothing once the player shows something else', () => {
    const player = stage()
    const live = begin(player, { from: 4 })
    live?.restart()
    live?.end()
    expect(player).toMatchObject({ outside: null, time: 7 })
    player.time = 3
    live?.end()
    live?.restart()
    live?.setAuto(true)
    expect(live?.hit(don, 0)).toBe(false)
    expect(player).toMatchObject({ outside: null, time: 3, amended: 0 })
  })
})
