import { afterEach, describe, expect, it, vi } from 'vitest'
import { browserPlatform } from '@/platform/browser'
import { CANONICAL_ROOT, distributionRoots, MIRROR_ROOT } from '@/platform/distribution'
import { POLICY } from '../desktop/scheme'

afterEach(() => vi.unstubAllGlobals())

describe('where published files are read from', () => {
  it('is both roots, the nearer one first', () => {
    expect(distributionRoots(false)).toEqual([CANONICAL_ROOT, MIRROR_ROOT])
    expect(distributionRoots(true)).toEqual([MIRROR_ROOT, CANONICAL_ROOT])
  })

  it('goes by where the website had the editor itself read from', async () => {
    for (const [baseURI, mirror] of [
      [`${MIRROR_ROOT}edit/0123456789abcdef/`, true],
      [`${CANONICAL_ROOT}edit/0123456789abcdef/`, false],
      ['http://127.0.0.1:5290/', false],
    ] as const) {
      vi.stubGlobal('document', { baseURI })
      expect(await browserPlatform().prefersMirror()).toBe(mirror)
    }
  })

  it('is asked of the site on the desktop, once it has answered', async () => {
    const { prefersMirror } = await import('../desktop/distribution')
    const answers = [() => Promise.reject(new Error('offline')), async () => new Response('', { status: 503 }), async () => Response.json({ mirror: true })]
    const asked = vi.fn(() => answers.shift()!())
    vi.stubGlobal('fetch', asked)
    await expect(prefersMirror()).rejects.toThrow('offline')
    await expect(prefersMirror()).rejects.toThrow('503')
    expect([await prefersMirror(), await prefersMirror()]).toEqual([true, true])
    expect(asked).toHaveBeenCalledTimes(3)
  })

  it('is open to the desktop page, and nothing else is', () => {
    const connect = POLICY.split('; ').find((each) => each.startsWith('connect-src'))
    expect(connect).toBe(`connect-src 'self' blob: data: ${CANONICAL_ROOT} ${MIRROR_ROOT}`)
  })
})
