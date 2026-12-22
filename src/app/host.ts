// A project's folder as the editor's ChartHost.

import type { ChartHost } from '@/store/editor'
import { type Project, writeProject } from './projects'

/** A name as the chart writes it, in a folder of names: exactly, else as Windows and macOS find it, without regard to case. */
export function matching(names: readonly string[], asked: string): string | null {
  const wanted = asked.replace(/\\/g, '/').replace(/^\.\//, '')
  return names.find((name) => name === wanted) ?? names.find((name) => name.toLowerCase() === wanted.toLowerCase()) ?? null
}

export type ProjectHost = ChartHost & { close(): Promise<void> }

export function projectHost(project: Project, chart: Uint8Array | null, unsaved: string | null): ProjectHost {
  const { folder, file } = project
  let block = file.lastBlock
  /** Where the editor was left, for the next time. Not worth a word when it cannot be written. */
  const keepBlock = async () => {
    if (!folder.writable || block === file.lastBlock) return
    file.lastBlock = block
    try {
      await writeProject(project)
    } catch (error) {
      console.warn('The project file could not be written.', error)
    }
  }
  return {
    name: file.name,
    path: folder.path ? `${folder.path}${folder.path.includes('\\') ? '\\' : '/'}${file.chart}` : `${folder.name}/${file.chart}`,
    hosted: false,
    readOnly: !folder.writable,
    unsaved,
    // Read before the editor is made (for the draft); a later reading asks for what is there then.
    readChart: async () => {
      const first = chart
      chart = null
      return first ?? folder.read(file.chart)
    },
    async saveChart(text) {
      await folder.write(file.chart, text)
      await keepBlock()
    },
    async readFile(name) {
      const exact = await folder.read(name)
      if (exact) return exact
      const other = matching(await folder.list(true), name)
      return other === null || other === name ? null : folder.read(other)
    },
    writeFile: (name, data) => folder.write(name, data),
    lastBlock: file.lastBlock,
    blockChanged(next) {
      block = next
    },
    dirtyChanged() {},
    close: keepBlock,
  }
}
