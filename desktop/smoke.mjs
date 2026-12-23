// Starts the packaged app and tries what only it can do, over the DevTools protocol.
//
//   node desktop/smoke.mjs <the app's program> [folder for screenshots]
//
// Everything is in a temporary folder (--user-data-dir): the person's own data is not touched.

import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

const [program, pictures] = process.argv.slice(2)
if (!program) throw new Error('Usage: node desktop/smoke.mjs <program> [folder for screenshots]')

const work = await realpath(await mkdtemp(join(tmpdir(), 'ourtaikoedit-smoke-')))
const data = join(work, 'data')
const projects = join(work, 'projects')
const old = join(projects, 'Old project')
const TJA = 'TITLE:Smoke\nBPM:120\nCOURSE:Oni\nLEVEL:5\n#START\n1010,\n#END\n'
await mkdir(old, { recursive: true })
await mkdir(data)
await writeFile(join(old, 'old.tja'), TJA)
await writeFile(join(old, 'ourtaikoedit.json'), JSON.stringify({ name: 'Old project', chartType: 'tja', chart: 'old.tja', created: '2026-12-01T00:00:00+00:00', lastBlock: 0 }))
await writeFile(join(work, 'secret.txt'), 'no')
// As the old app left them.
await writeFile(join(data, 'settings.json'), JSON.stringify({ language: 'en', projectsFolder: projects, transcodeFolder: '/kept', window: { width: 1300, height: 820, maximized: false } }))
await writeFile(join(data, 'projects.json'), JSON.stringify([{ folder: old, lastOpened: '2026-12-01T00:00:00+00:00' }]))

// What the player reads (src/platform/distribution.ts).
const PUBLISHED = [
  'https://distrib.ourtaiko.org/stage/otanim/index.json',
  'https://static.sakura-bot.cn/ourtaiko/stage/otanim/index.json',
]

const wait = (ms) => new Promise((done) => setTimeout(done, ms))

async function start(...args) {
  const child = spawn(resolve(program), [`--user-data-dir=${data}`, '--remote-debugging-port=0', ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  child.stdout.on('data', (text) => (said += text))
  child.stderr.on('data', (text) => (said += text))
  const gone = new Promise((done) => child.on('exit', done))
  return { child, gone, said: () => said }
}

/** The page, to run code in and to look at. */
async function pageOf(app) {
  for (let tries = 0; tries < 150; tries++, await wait(200)) {
    const port = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(app.said())?.[1]
    if (!port) continue
    const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((answer) => answer.json())
    const page = pages.find((each) => each.type === 'page' && each.url.startsWith('app://ourtaikoedit/'))
    if (!page) continue
    const socket = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = fail)))
    let last = 0
    const waiting = new Map()
    const problems = []
    socket.onmessage = ({ data: text }) => {
      const message = JSON.parse(text)
      if (message.id) return waiting.get(message.id)?.(message)
      if (message.method === 'Runtime.exceptionThrown') problems.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
      if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') problems.push(`${message.params.entry.text} ${message.params.entry.url ?? ''}`)
    }
    const send = (method, params = {}) =>
      new Promise((done, fail) => {
        const id = ++last
        waiting.set(id, (message) => (message.error ? fail(new Error(message.error.message)) : done(message.result)))
        socket.send(JSON.stringify({ id, method, params }))
      })
    await send('Runtime.enable')
    await send('Log.enable')
    const run = async (code) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, allowUnsafeEvalBlockedByCSP: false })
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
      return result.value
    }
    const until = async (code, what) => {
      for (let tries = 0; tries < 100; tries++, await wait(200)) if (await run(`return Boolean(${code})`)) return
      throw new Error(`Never came: ${what}. The page: ${await run('return document.body.innerText.slice(0, 600)')}\n${problems.join('\n')}`)
    }
    const picture = async (name) => {
      if (!pictures) return
      await mkdir(pictures, { recursive: true })
      await writeFile(join(pictures, `${name}.png`), Buffer.from((await send('Page.captureScreenshot')).data, 'base64'))
    }
    return { send, run, until, picture, problems }
  }
  throw new Error(`The page never came.\n${app.said()}`)
}

const check = (what) => console.log(`ok  ${what}`)
let app = await start()
try {
  let page = await pageOf(app)
  await page.until(`document.body.innerText.includes('Old project')`, 'the project list')
  // Its chart's title and difficulty: the folder was read, not only listed.
  await page.until(`document.body.innerText.includes('Smoke') && document.body.innerText.includes('★5')`, 'what the old project holds')
  check('starts, and lists the old app\'s projects')
  await page.picture('projects')

  assert.deepEqual(await page.run('return [typeof require, typeof process, location.origin, isSecureContext, Object.keys(window.ourtaikoedit).length > 20]'), ['undefined', 'undefined', 'app://ourtaikoedit', true, true])
  check('the page has the bridge and nothing of Node')

  const json = JSON.stringify
  const made = await page.run(`return window.ourtaikoedit.createFolder('Made', ${json(projects)})`)
  assert.equal(made.ok, true, json(made))
  assert.equal((await page.run(`return window.ourtaikoedit.writeFile(${json(made.value.path)}, 'sub/made.tja', ${json(TJA)})`)).ok, true)
  assert.equal(await readFile(join(projects, 'Made/sub/made.tja'), 'utf8'), TJA)
  assert.deepEqual((await page.run(`return window.ourtaikoedit.listFiles(${json(made.value.path)}, true)`)).value, ['sub/made.tja'])
  assert.equal(await page.run(`return new TextDecoder().decode((await window.ourtaikoedit.readFile(${json(made.value.path)}, 'sub/made.tja')).value)`), TJA)
  check('makes a project folder, writes, lists and reads it')

  for (const code of [
    `readFile(${json(work)}, 'secret.txt')`,
    `readFile(${json(made.value.path)}, '../../secret.txt')`,
    `readPicked(${json(join(work, 'secret.txt'))})`,
    `writeFile(${json(work)}, 'new.txt', 'x')`,
    `readData('../secret.txt')`,
    `readData('folders.json')`,
    `openExternal('file:///etc/hosts')`,
  ]) assert.equal((await page.run(`return window.ourtaikoedit.${code}`)).ok, false, code)
  check('refuses what is outside the folders it knows')

  await page.run(`location.href = 'https://example.com/'; await new Promise((done) => setTimeout(done, 500))`)
  assert.equal(await page.run('return location.origin'), 'app://ourtaikoedit')
  assert.equal(await page.run(`return fetch('https://example.com/').then(() => 'reached', () => 'blocked')`), 'blocked')
  assert.equal(await page.run(`try { return (0, eval)('1') } catch { return 'blocked' }`), 'blocked')
  check('stays where it is; loads and evaluates nothing from elsewhere')

  // Whether the page may ask, not whether the network answers: that is not the app's.
  const refused = await page.run(`
    const refused = []
    const hear = (event) => refused.push(event.blockedURI)
    document.addEventListener('securitypolicyviolation', hear)
    await Promise.all(${json(PUBLISHED)}.map((address) => fetch(address, { signal: AbortSignal.timeout(5000) }).catch(() => {})))
    document.removeEventListener('securitypolicyviolation', hear)
    return refused`)
  assert.deepEqual(refused, [])
  check('may read what OurTaiko publishes, on both roots')

  page.problems.length = 0
  await page.run(`[...document.querySelectorAll('[data-open]')].find((each) => each.innerText.includes('Old project')).click()`)
  await page.until(`document.querySelector('.monaco-editor .view-lines')?.innerText.includes('1010') && document.querySelector('canvas')`, 'the editor')
  await wait(2500)
  await page.picture('editor')
  assert.deepEqual(page.problems, [])
  check('opens a chart in the editor without an error')

  const ffmpeg = (await page.run('return window.ourtaikoedit.ffmpegStatus()')).value
  if (ffmpeg.path) {
    const made = await page.run(`return window.ourtaikoedit.ffmpegRun({ id: 1, args: ['-hide_banner', '-f', 'lavfi', '-i', 'sine=d=1', 'output.wav'], inputs: [], outputs: ['output.wav'], anyCode: false })
      .then((answer) => answer.ok ? { ok: true, name: answer.value.outputs[0][0], size: answer.value.outputs[0][1].length } : answer)`)
    assert.equal(made.ok && made.name === 'output.wav' && made.size > 80_000, true, json(made))
    assert.equal((await page.run(`return window.ourtaikoedit.ffmpegRun({ id: 2, args: ['-i', '/etc/hosts', 'output.wav'], inputs: [], outputs: ['output.wav'], anyCode: true })`)).ok, false)
    check(`runs the computer's ffmpeg (${ffmpeg.path})`)
  } else console.log('--  no ffmpeg on this computer to try')

  // A second start hands its path over to the first and ends.
  const other = join(projects, 'Other')
  await mkdir(other)
  await writeFile(join(other, 'other.tja'), TJA.replace('1010', '2222'))
  const editorSays = (text) => `document.querySelector('.monaco-editor .view-lines')?.innerText.includes('${text}')`
  await page.run(`document.querySelector('.monaco-editor textarea, .monaco-editor .native-edit-context').focus()`)
  await page.send('Input.insertText', { text: '3' })
  await page.until(editorSays('31010'), 'what was typed')
  const second = await start(join(other, 'other.tja'))
  await second.gone
  await page.until(`document.querySelector('[role=alertdialog], [role=dialog]')`, 'the question about unsaved work')
  await page.picture('unsaved')
  assert.equal(await page.run(`return ${editorSays('31010')}`), true)
  const press = (label) => page.run(`[...document.querySelectorAll('[role=alertdialog] button, [role=dialog] button')].find((each) => each.innerText.trim() === ${json(label)}).click()`)
  await press('Cancel')
  await page.until(`!document.querySelector('[role=alertdialog], [role=dialog]') && ${editorSays('31010')}`, 'the chart that stayed')
  await (await start(join(other, 'other.tja'))).gone
  await page.until(`document.querySelector('[role=alertdialog], [role=dialog]')`, 'the question, again')
  await press("Don't Save")
  await page.until(editorSays('2222'), 'the chart of the second start')
  assert.equal(await readFile(join(old, 'old.tja'), 'utf8'), TJA)
  check('a second start hands its chart to the first, which asks about unsaved text before it goes')

  // Not waited for: the connection ends before its answer.
  void page.send('Browser.close')
  await Promise.race([app.gone, wait(8000).then(() => Promise.reject(new Error('It does not end.')))])
  const settings = JSON.parse(await readFile(join(data, 'settings.json'), 'utf8'))
  assert.equal(settings.transcodeFolder, '/kept')
  const kept = JSON.parse(await readFile(join(data, 'folders.json'), 'utf8'))
  for (const folder of [old, join(projects, 'Made'), other]) assert.ok(kept.folders.includes(folder), `${basename(folder)} is known`)
  assert.deepEqual((await readdir(data)).filter((name) => name.endsWith('.saving')), [])
  check('ends, with the old app\'s settings and the folders kept')

  app = await start(join(other, 'other.tja'))
  page = await pageOf(app)
  await page.until(`document.querySelector('.monaco-editor .view-lines')?.innerText.includes('2222') && document.body.innerText.includes('Other')`, 'the chart of the command line')
  check('starts again with a chart on the command line')
  await page.picture('again')

  // Told to end from outside while nothing is being written (Windows only ever ends it by force).
  if (process.platform !== 'win32') {
    await wait(1000)
    app.child.kill('SIGTERM')
    await Promise.race([app.gone, wait(8000).then(() => Promise.reject(new Error('It does not end when told to from outside.')))])
    check('ends when told to from outside')
  }
} finally {
  // (By force: one that does not end would be left there.)
  app.child.kill('SIGKILL')
  await app.gone
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
