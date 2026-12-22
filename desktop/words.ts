// The words of the main process's own menu and dialogs. The page's are in the page.

import words from '../src/i18n/parts/desktop.json'

export type Language = 'en' | 'zh' | 'ja'
export type Key = keyof typeof words

/** The settings' language ("system": the computer's first that the app speaks). */
export function languageOf(setting: unknown, system: readonly string[]): Language {
  for (const name of setting === 'system' || typeof setting !== 'string' ? system : [setting]) {
    const short = name.slice(0, 2).toLowerCase()
    if (short === 'en' || short === 'zh' || short === 'ja') return short
  }
  return 'en'
}

export type Say = (key: Key, ...args: string[]) => string
export const sayIn =
  (language: Language): Say =>
  (key, ...args) =>
    words[key][language].replace(/\{(\d+)\}/g, (whole, n: string) => args[Number(n)] ?? whole)
