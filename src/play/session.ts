// A play judged from presses made as it runs, by the game's rules (OTView's PlaySession, which the
// chart playing itself and recorded plays are judged by as well). The player shows it (OutsidePlay).
//
// What was pressed and when is kept, so that the same play can be made again beside itself
// (`again`) and run ahead: that is how the drum of a play left to itself half way is known before
// it is due.

import type { OutsidePlay } from 'otview'
import { type BranchRoute, type TaikoChart, hasAllRoutes } from 'otview/chart'
import { type Judged, PlaySession } from 'otview/play'

/**
 * How a live play is started. `from`: the chart time it is judged from, the notes before it passed
 * over (null: the whole chart); `before`: the route the branches before that went; `auto`: the
 * chart plays itself, for now; `rate`: the playback rate its windows are widened for.
 */
export type Attempt = { from: number | null; before: BranchRoute; auto: boolean; rate: number }

/** What was done to it: a press at a time, or the chart playing itself from here on, or no longer. */
type Move = { reached: number; time: number; ka: boolean } | { reached: number; auto: boolean }

export class LiveSession implements OutsidePlay {
  readonly session: PlaySession
  private playsItself: boolean
  /** The furthest it was brought to. */
  private at: number
  private readonly moves: Move[] = []

  /** It stands at `time`. */
  constructor(
    private readonly chart: TaikoChart,
    private readonly attempt: Attempt,
    time: number,
  ) {
    this.playsItself = attempt.auto
    this.at = time
    this.session = this.opened()
    this.session.advance(time, attempt.auto)
  }

  get from(): number | null {
    return this.attempt.from
  }

  get auto(): boolean {
    return this.playsItself
  }

  get reached(): number {
    return this.at
  }

  private opened(): PlaySession {
    const { chart } = this
    const { from, before, rate } = this.attempt
    // Without all its routes a branch has no conditions to judge: such a chart keeps to one route.
    const forced = chart.branches.every(hasAllRoutes) ? undefined : before
    return from === null ? PlaySession.create(chart, forced, rate) : PlaySession.practiceAt(chart, from, forced, rate, before)
  }

  advance(time: number): Judged[] {
    this.at = Math.max(this.at, time)
    return this.session.advance(time, this.playsItself)
  }

  setAuto(auto: boolean): void {
    if (this.playsItself === auto) return
    this.playsItself = auto
    this.moves.push({ reached: this.at, auto })
  }

  /**
   * A press at its own time, which may be a little before the time the play was brought to (the
   * frame was drawn before the press was told of): what it judged. Nothing while it plays itself.
   */
  press(ka: boolean, time: number): Judged[] {
    if (this.playsItself) return []
    this.moves.push({ reached: this.at, time, ka })
    this.at = Math.max(this.at, time)
    return this.session.hit(ka, time)[1]
  }

  /** The same play made again, as far as this one is. */
  again(): PlaySession {
    const session = this.opened()
    let { auto } = this.attempt
    for (const move of this.moves) {
      session.advance(move.reached, auto)
      if ('auto' in move) auto = move.auto
      else session.hit(move.ka, move.time)
    }
    session.advance(this.at, auto)
    return session
  }
}
