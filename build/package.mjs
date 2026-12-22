// Packages the built app (dist/, dist-desktop/) with electron-builder into release/.
//
//   node build/package.mjs [--mac|--win|--linux] [--arm64] [--x64] [--dir] [--version 0.2.0] [--build 0.2.0-123]
//
// --version: the app's version (package.json's otherwise); --build: the shipped one, in the file
// names. Signed when the environment holds a certificate as electron-builder reads it (CSC_LINK or
// CSC_NAME); otherwise a Mac app gets an ad-hoc signature, since Apple silicon runs nothing
// without one. Nothing is published from here.

import { parseArgs } from 'node:util'
import { Arch, build, Platform } from 'electron-builder'

const flag = { type: 'boolean', default: false }
const { values } = parseArgs({ options: { mac: flag, win: flag, linux: flag, arm64: flag, x64: flag, dir: flag, version: { type: 'string' }, build: { type: 'string' } } })

const here = { darwin: 'mac', win32: 'win', linux: 'linux' }[process.platform]
const names = ['mac', 'win', 'linux'].filter((name) => values[name])
const platforms = { mac: Platform.MAC, win: Platform.WINDOWS, linux: Platform.LINUX }
const archs = [...(values.arm64 ? [Arch.arm64] : []), ...(values.x64 ? [Arch.x64] : [])]

// Architectures are for --dir; installers are made for those package.json names.
const targets = new Map()
for (const name of names.length > 0 ? names : [here]) {
  for (const [platform, byArch] of platforms[name].createTarget(values.dir ? 'dir' : null, ...archs)) targets.set(platform, byArch)
}

const signed = Boolean(process.env.CSC_LINK || process.env.CSC_NAME)
const files = await build({
  targets,
  publish: 'never',
  config: {
    ...(values.version ? { extraMetadata: { version: values.version } } : {}),
    ...(values.build ? { buildVersion: values.build, artifactName: `\${productName}-${values.build}-\${os}-\${arch}.\${ext}` } : {}),
    // The hardened runtime loads only code of the same signer, which an ad-hoc signature has none of.
    ...(signed ? {} : { mac: { identity: '-', hardenedRuntime: false } }),
  },
})
for (const file of files) console.log(file)
