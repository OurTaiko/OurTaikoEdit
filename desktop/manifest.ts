// The ffmpeg the app downloads, as the signed manifest on the release CDN describes it:
//
//   { "kind": "ourtaikoedit-ffmpeg", "version": "8.0.1-1", "published": "2026-11-20T12:00:00Z",
//     "source": "8.0.1-1/source/",
//     "platforms": { "osx-arm64": { "url": "8.0.1-1/osx-arm64/ffmpeg.zip", "sha256": "…", "size": 123 }, … },
//     "signature": { "algorithm": "Ed25519", "keyId": "…", "value": "<base64>" } }
//
// The signature is over the RFC 8785 form of the manifest without its "signature", by a key the
// app knows (never one the manifest brings). Addresses are relative to the manifest's own.

import { createPublicKey, verify } from 'node:crypto'

export const MANIFEST = 'https://distrib.sparkbarry.com/OurTaikoEdit/tools/ffmpeg/manifest.json'
/** By key id. Keep a retired one until no published manifest uses it. */
export const TRUSTED: Readonly<Record<string, string>> = { 'ourtaikoedit-tools-2026': '0+p8vbZQiYRsHjdx3Kje2PLG/7M1kRYpxmyRYOLz9pI=' }

export type Package = { url: string; sha256: string; size: number }
export type Manifest = { version: string; /** Milliseconds. */ published: number; packages: ReadonlyMap<string, Package> }

const bad = (why: string) => new Error(`The ffmpeg manifest cannot be used: ${why}.`)

type Fields = Record<string, unknown>
const isFields = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value)

/** RFC 8785 for what manifests hold: numbers only as whole ones, whose form is their digits. */
export function canonical(value: unknown): string {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw bad(`${value} is not a whole number`)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (!isFields(value)) return JSON.stringify(value)
  // The default order is by UTF-16 units, as the RFC wants it.
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
    .join(',')}}`
}

/** An Ed25519 key of 32 bytes in the envelope Node reads. */
const publicKey = (raw: string) => createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(raw, 'base64')]), format: 'der', type: 'spki' })

export function readManifest(json: string, address: string, keys: Readonly<Record<string, string>> = TRUSTED): Manifest {
  const read = JSON.parse(json) as unknown
  if (!isFields(read)) throw bad('it is not an object')
  const { signature, ...signed } = read
  if (!isFields(signature) || signature.algorithm !== 'Ed25519' || typeof signature.value !== 'string') throw bad('it is not signed')
  const key = typeof signature.keyId === 'string' && Object.hasOwn(keys, signature.keyId) ? keys[signature.keyId] : null
  if (!key) throw bad('its key is not known')
  if (!verify(null, Buffer.from(canonical(signed)), publicKey(key), Buffer.from(signature.value, 'base64'))) throw bad('its signature does not match')

  if (signed.kind !== 'ourtaikoedit-ffmpeg') throw bad('it is for something else')
  const { version, published, platforms } = signed
  // It names a folder.
  if (typeof version !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(version) || version.endsWith('.partial')) throw bad('its version is not one')
  const time = typeof published === 'string' ? Date.parse(published) : NaN
  if (Number.isNaN(time)) throw bad('its time is not one')
  if (!isFields(platforms)) throw bad('it has no platforms')
  const packages = new Map<string, Package>()
  for (const [platform, about] of Object.entries(platforms)) {
    if (!isFields(about) || typeof about.url !== 'string' || typeof about.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(about.sha256)) throw bad(`${platform} is not described`)
    if (typeof about.size !== 'number' || about.size <= 0) throw bad(`${platform} has no size`)
    const url = new URL(about.url, address)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw bad(`${platform} is not on the web`)
    packages.set(platform, { url: url.href, sha256: about.sha256.toLowerCase(), size: about.size })
  }
  return { version, published: time, packages }
}
