// A chart open in Monaco: its model beside its store. Monaco asks its providers about a model;
// here they find the chart it belongs to.

import type { ChartLanguage } from '@/model/types'
import type { EditorStore } from '@/store/types'
import { LANGUAGE, monaco } from './monaco'
import { TokenTable } from './tokens'

type Model = monaco.editor.ITextModel

const open = new Map<Model, OpenChart>()
/** The chart whose model is being made: Monaco asks for the first state before the model is known. */
let making: OpenChart | null = null

export const chartOf = (model: Model): OpenChart | undefined => open.get(model)
export const chartBeingColoured = (): OpenChart | null => making

export class OpenChart {
  readonly store: EditorStore
  readonly model: Model
  readonly table: TokenTable
  editor: monaco.editor.ICodeEditor | null = null
  #text = ''
  #version = -1
  #waiting = new Set<() => void>()
  readonly #unsubscribe: () => void

  constructor(store: EditorStore) {
    this.store = store
    this.table = new TokenTable({
      version: () => this.model.getVersionId(),
      tokens: () => this.language.highlight(this.text()),
      line: (number) => (number >= 1 && number <= this.model.getLineCount() ? this.model.getLineContent(number) : null),
      visible: () => {
        const ranges = this.editor?.getVisibleRanges() ?? []
        return ranges.length === 0 ? null : [ranges[0].startLineNumber, ranges[ranges.length - 1].endLineNumber]
      },
    })
    making = this
    this.model = monaco.editor.createModel(store.getState().text, LANGUAGE)
    open.set(this.model, this)
    this.#unsubscribe = store.subscribe((state, before) => {
      if (state.analysis !== before.analysis) this.#wake()
    })
  }

  get language(): ChartLanguage {
    return this.store.language
  }

  /** The model's exact text, line ends as the file has them. */
  text(): string {
    const version = this.model.getVersionId()
    if (version !== this.#version) {
      this.#text = this.model.getValue()
      this.#version = version
    }
    return this.#text
  }

  /** The analysis is of what is in the editor now. */
  get settled(): boolean {
    return this.store.getState().analysis.text === this.text()
  }

  /**
   * Waits for the analysis of the text as it is now, which the store makes when typing rests: what
   * is drawn beside the code (hints, folds) then costs a keystroke nothing. False when the text
   * changed again or the editor closed: whoever asked is asked again.
   */
  whenSettled(token: monaco.CancellationToken): Promise<boolean> {
    if (this.settled) return Promise.resolve(true)
    return new Promise((resolve) => {
      const done = (value: boolean) => {
        this.#waiting.delete(look)
        cancelled.dispose()
        resolve(value)
      }
      const look = () => {
        if (this.model.isDisposed()) done(false)
        else if (this.settled) done(true)
      }
      const cancelled = token.onCancellationRequested(() => done(false))
      this.#waiting.add(look)
    })
  }

  #wake(): void {
    for (const look of [...this.#waiting]) look()
  }

  dispose(): void {
    this.#unsubscribe()
    open.delete(this.model)
    if (making === this) making = null
    this.model.dispose()
    this.#wake()
  }
}
