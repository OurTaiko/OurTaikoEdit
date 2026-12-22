import { useEffect, useState, type ComponentType, type ReactNode } from 'react'

type Loaded<P> = ComponentType<P>

/**
 * A part of the scene in a file of its own, fetched when it is first drawn. A failure to fetch it is
 * thrown where it is drawn, for the Boundary around it; drawn again it is fetched again (React's
 * `lazy` would keep the failure).
 */
export function part<P extends object>(load: () => Promise<Loaded<P>>, waiting: ReactNode = null): ComponentType<P> {
  let loaded: Loaded<P> | null = null
  return function Part(props: P) {
    const [Drawn, setDrawn] = useState<Loaded<P> | null>(() => loaded)
    const [failed, setFailed] = useState<{ error: unknown } | null>(null)
    useEffect(() => {
      if (Drawn) return
      let gone = false
      load().then(
        (component) => {
          loaded = component
          if (!gone) setDrawn(() => component)
        },
        (error: unknown) => !gone && setFailed({ error }),
      )
      return () => {
        gone = true
      }
    }, [Drawn])
    if (failed) throw failed.error
    return Drawn ? <Drawn {...props} /> : waiting
  }
}
