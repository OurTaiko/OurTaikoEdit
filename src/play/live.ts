// The chart played by hand: begun, pressed, left to itself, begun again and ended. The judging is
// session.ts's; the clock, the picture and the sounds are the player's, which shows the session.

import type { Player, Press } from 'otview'
import { BranchRoute, type TaikoChart } from 'otview/chart'
import { LiveSession } from './session'

/** What is asked of the player. */
export type LivePlayer = Pick<Player, 'begin' | 'time' | 'state' | 'outside' | 'showPlay' | 'showPress' | 'amendPlay' | 'timeAt' | 'start'>

export type LiveOptions = {
  /** The chart time to play from, the notes before it passed over; null for the whole chart. */
  from: number | null
  /** Whether the chart plays itself at first. */
  auto: boolean
  /** The route (0–2) the branches before `from` went; those after it are judged. Another number is the normal one. */
  route: number
}

/** A play from the middle begins this many real seconds before the place asked for. */
const LEAD = 2

const routeOf = (route: number): BranchRoute => (route === BranchRoute.Expert || route === BranchRoute.Master ? route : BranchRoute.Normal)

export class LivePlay {
  private session: LiveSession | null = null
  /** Where the chart stood, to go back to. */
  private readonly stood: number

  private constructor(
    private readonly player: LivePlayer,
    /** The chart the player shows. */
    private readonly chart: TaikoChart,
    private readonly options: LiveOptions,
  ) {
    this.stood = player.time
  }

  /** Begins at once; null if the player has nothing to play. */
  static begin(player: LivePlayer, chart: TaikoChart, options: LiveOptions): LivePlay | null {
    const live = new LivePlay(player, chart, options)
    return live.open(options.auto) ? live : null
  }

  private open(auto: boolean): boolean {
    const { player, chart } = this
    const { from, route } = this.options
    const { rate } = player.state
    const time = from === null ? player.begin : from - LEAD * rate
    this.session = new LiveSession(chart, { from, before: routeOf(route), auto, rate }, time)
    if (!player.showPlay(this.session, time)) return false
    void player.start()
    return true
  }

  /** Whether it is what the player shows: not once it was ended, or another chart was opened. */
  get under(): boolean {
    return this.session !== null && this.player.outside === this.session
  }

  get auto(): boolean {
    return this.session?.auto ?? false
  }

  /**
   * A press, judged at what was heard at the event's `timeStamp`. False if nothing is played by
   * hand now.
   */
  hit(press: Press, stamp: number): boolean {
    const { player, session } = this
    if (!session || !this.under || session.auto) return false
    const { playing, result } = player.state
    if (!playing || result) return false
    player.showPress(press, session.press(press.ka, player.timeAt(stamp)))
    return true
  }

  /** The chart plays itself from here on, or the player does again. */
  setAuto(auto: boolean): void {
    const { player, session } = this
    if (session && this.under && session.auto !== auto) player.amendPlay(() => session.setAuto(auto))
  }

  /** From its beginning again, at once. */
  restart(): void {
    if (this.under) this.open(this.auto)
  }

  /** The chart stands where it did before, paused. */
  end(): void {
    if (this.under) this.player.showPlay(null, this.stood)
  }
}
