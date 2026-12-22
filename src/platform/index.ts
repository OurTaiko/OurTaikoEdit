import { browserPlatform } from './browser'
import { desktopPlatform } from './desktop'
import type { Platform } from './types'

export type * from './types'

let current: Platform | undefined

/** The desktop's when its preload script put `window.ourtaikoedit` there, else the browser's. */
export function platform(): Platform {
  current ??= typeof window !== 'undefined' && 'ourtaikoedit' in window ? desktopPlatform() : browserPlatform()
  return current
}

/** Tests put their own. */
export function usePlatform(other: Platform): void {
  current = other
}
