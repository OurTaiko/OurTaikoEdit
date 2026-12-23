// Which of the two roots of OurTaiko's published files is for whoever is here: the website knows
// by where it is asked from. The main process asks; the site does not answer other pages.

const ADDRESS = 'https://net.ourtaiko.org/api/v2/distribution/source'
const PATIENCE_MS = 3000

let asked: Promise<boolean> | null = null

/** Asked once; again if it could not be. Rejects then. */
export function prefersMirror(): Promise<boolean> {
  asked ??= ask().catch((error: unknown) => {
    asked = null
    throw error
  })
  return asked
}

async function ask(): Promise<boolean> {
  const response = await fetch(ADDRESS, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(PATIENCE_MS) })
  if (!response.ok) throw new Error(`${ADDRESS}: ${response.status}`)
  return ((await response.json()) as { mirror?: unknown } | null)?.mirror === true
}
