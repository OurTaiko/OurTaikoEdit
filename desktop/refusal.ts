import type { Answer } from '../src/platform/desktop/bridge'

/** An error the page has words for: a key of its strings and what goes in them. */
export class Refusal extends Error {
  readonly args: string[]
  constructor(
    readonly key: string,
    ...args: string[]
  ) {
    super([key, ...args].join(' '))
    this.args = args
  }
}

export const isStop = (error: unknown): boolean => error instanceof Error && error.name === 'AbortError'

/** Runs what the page asked for; what goes wrong is an answer too. */
export async function answer<T>(work: () => Promise<T> | T): Promise<Answer<T>> {
  try {
    return { ok: true, value: await work() }
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, stopped: false, message: error.message, key: error.key, args: error.args }
    return { ok: false, stopped: isStop(error), message: error instanceof Error ? error.message : String(error) }
  }
}
