// Opening a chart: its text, what was not saved of it the last time, and the editor's store.

import { flushSync } from 'react-dom'
import { language, t } from '@/i18n'
import { platform } from '@/platform'
import type { ChartHost } from '@/store/editor'
import type { EditorStore } from '@/store/types'
import { Button, Dialog } from '@/ui'
import { chooseChart, sayError } from './ask'
import { type Draft, dropDraft, hash, keepDraft, readDraft } from './drafts'
import { readText } from './encoding'
import { projectHost } from './host'
import { markOpened, openFolder, type Project } from './projects'
import { ask, showScene, useApp } from './state'

const lines = (text: string) => text.replace(/\r\n?/g, '\n')

/** The draft of a chart when the person wants it back; one that is what the file has is let go. */
async function recover(of: string, saved: string, asking?: () => void): Promise<string | null> {
  const draft = await readDraft(of)
  if (!draft) return null
  if (lines(draft.text) !== lines(saved)) {
    asking?.()
    if (await offer(draft, draft.from !== hash(saved))) return draft.text
  }
  await dropDraft(of)
  return null
}

function offer(draft: Draft, changed: boolean): Promise<boolean> {
  const time = new Date(draft.time).toLocaleString(language(), { dateStyle: 'medium', timeStyle: 'short' })
  return ask((answer) => (
    <Dialog
      title={t('DraftTitle')}
      onSubmit={() => answer(true)}
      width={440}
      footer={
        <>
          <Button onClick={() => answer(false)}>{t('DraftDiscard')}</Button>
          <Button variant="accent" type="submit">
            {t('DraftRestore')}
          </Button>
        </>
      }
    >
      <p className="text-muted">{t('DraftText', time)}</p>
      {changed ? <p className="text-warning">{t('DraftStale')}</p> : null}
    </Dialog>
  ))
}

export type Opened = {
  store: EditorStore
  /** What is unsaved is let go (the person said so). */
  letGo(): Promise<void>
  done(): Promise<void>
}

/** The store of a chart, with its unsaved text looked after. `of` names it among the drafts; `asking` is told before the person is asked about one. */
export async function openChart(of: string, chart: Uint8Array | null, host: (unsaved: string | null) => ChartHost, asking?: () => void): Promise<Opened> {
  const saved = chart ? readText(chart).text : ''
  const unsaved = await recover(of, saved, asking)
  const { createEditor } = await import('@/store/editor')
  const store = await createEditor(host(unsaved))
  const draft = keepDraft(of, store, saved)
  return {
    store,
    letGo: draft.letGo,
    async done() {
      draft.stop()
      store.do.dispose()
      await draft.letGo()
    },
  }
}

async function openProject(project: Project): Promise<void> {
  const { folder, file } = project
  showScene({ kind: 'opening', name: file.name })
  const chart = await folder.read(file.chart)
  if (!chart) throw new Error(t('FileMissing', file.chart))
  let host: ReturnType<typeof projectHost> | undefined
  const { store, done } = await openChart(folder.id, chart, (unsaved) => (host = projectHost(project, chart, unsaved)))
  await markOpened(folder.id)
  const close = async () => {
    // The scene is gone before its store is.
    flushSync(() => showScene({ kind: 'projects' }))
    await host?.close()
    await done()
  }
  const leave = async () => {
    if (await store.do.confirmLeave()) await close()
  }
  showScene({ kind: 'editor', chart: { store, writeFile: (name, data) => folder.write(name, data), leave: () => void leave(), close: () => void close() } })
}

/** Runs what may open a project; a failure is said and the list is there again. */
export async function opening(title: string, open: () => Promise<Project | null>): Promise<void> {
  try {
    const project = await open()
    if (project) await openProject(project)
  } catch (error) {
    showScene({ kind: 'projects' })
    await sayError(title, error)
  }
}

export const choose = (name: string) => (charts: string[]) => chooseChart(name, charts)

/** A project of the list, from a click (so that the browser may ask for its folder). */
export const openTracked = (id: string) =>
  opening(t('CouldNotOpenProject'), async () => {
    const folder = await platform().folders.open(id, true)
    if (!folder) throw new Error(t('FolderMissing'))
    return openFolder(folder, choose(folder.name))
  })

export function unsavedWork(): boolean {
  const { scene } = useApp.getState()
  return scene.kind === 'editor' && scene.chart.store.getState().dirty
}

