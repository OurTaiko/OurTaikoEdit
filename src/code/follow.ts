// While the chart plays, the box moves with the slot being played and the caret goes with it. The
// person can still type: from the first move or change of theirs the caret is left alone, until
// playing starts again or they put the playhead somewhere by hand (which asks to be followed).
// Turning the wheel likewise leaves the view where they put it, until the slot is back in sight.

const WHEEL_REST = 1500

export class Follow {
  #playing = false
  #caretIsTheirs = false
  #wheelAt: number | null = null

  playing(playing: boolean): void {
    if (playing !== this.#playing) this.release()
    this.#playing = playing
  }

  /** Followed again: playing started, or the playhead was put somewhere by hand. */
  release(): void {
    this.#caretIsTheirs = false
    this.#wheelAt = null
  }

  /** The person moved the caret, or typed. */
  touched(): void {
    if (this.#playing) this.#caretIsTheirs = true
  }

  wheeled(now: number): void {
    if (this.#playing) this.#wheelAt = now
  }

  get caret(): boolean {
    return !this.#caretIsTheirs
  }

  /** Whether the view may scroll to the slot, which is in sight or not. */
  scroll(inSight: boolean, now: number): boolean {
    if (this.#caretIsTheirs) return false
    if (this.#wheelAt === null) return true
    if (!inSight || now - this.#wheelAt < WHEEL_REST) return false
    this.#wheelAt = null
    return true
  }
}

/**
 * Where to scroll so that a line is in sight, or null when it is well in sight already. The view
 * stays still while the slot walks down it, then turns the page: the line goes near the top, so
 * that what is played next is below it.
 */
export function pageTo(line: { top: number; height: number }, view: { top: number; height: number }): number | null {
  const at = line.top - view.top
  if (at >= line.height && at + line.height <= view.height * 0.85) return null
  // At the very top there is no line above to keep in sight.
  if (at >= 0 && at < line.height && view.top <= 0) return null
  return Math.max(0, line.top - Math.min(view.height * 0.2, line.height * 6))
}
