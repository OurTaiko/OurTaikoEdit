// The interface's words in English, Chinese (simplified) and Japanese. strings.json came from the
// old app (its {0} placeholders too); new words go into parts/<area>.json, same shape. A key
// missing from a language falls back to English, then to the key itself.
//
// Components call `const t = useT()` so that a change of language draws them again; other code
// calls `t` when it makes the words.

import { useSettings } from '@/store/settings'
import strings from './strings.json'

export type Language = 'en' | 'zh' | 'ja'
type Words = { en: string; zh: string; ja: string }

const table: Record<string, Words> = { ...strings }
for (const part of Object.values(import.meta.glob<Record<string, Words>>('./parts/*.json', { eager: true, import: 'default' }))) Object.assign(table, part)

/** The page's `?lang=` (the website's language, when embedded), else the system's. */
function systemLanguage(): Language {
  const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lang')
  for (const name of [asked, ...(typeof navigator === 'undefined' ? [] : navigator.languages)]) {
    const short = name?.slice(0, 2).toLowerCase()
    if (short === 'en' || short === 'zh' || short === 'ja') return short
  }
  return 'en'
}

export function language(setting = useSettings.getState().language): Language {
  return setting === 'system' ? systemLanguage() : setting
}

export type T = (key: string, ...args: (string | number)[]) => string

export function translate(to: Language, key: string, args: readonly (string | number)[]): string {
  const words = table[key]
  const text = words ? words[to] || words.en : key
  return args.length === 0 ? text : text.replace(/\{(\d+)\}/g, (whole, n: string) => String(args[Number(n)] ?? whole))
}

export const t: T = (key, ...args) => translate(language(), key, args)

/** English has a singular: a key ending in "One" is its word for one. */
export function plural(key: string, count: number): string {
  return language() === 'en' && count === 1 && table[key + 'One'] ? t(key + 'One', count) : t(key, count)
}

export function useLanguage(): Language {
  return language(useSettings((s) => s.language))
}

export function useT(): T {
  const to = useLanguage()
  return (key, ...args) => translate(to, key, args)
}

export const NATIVE_NAMES: Record<Language, string> = { en: 'English', zh: '简体中文', ja: '日本語' }
