// Monaco is most of the app's size, so it comes when the code is first shown. Its own words (the
// find box, the context menu) are a table that has to be there before its modules run: they are
// in the language the interface had then, and follow a change of it after the app starts again.

import { language, type Language } from '@/i18n'

const words: Record<Exclude<Language, 'en'>, () => Promise<unknown>> = {
  zh: () => import('monaco-editor/nls/lang/zh-cn.js'),
  ja: () => import('monaco-editor/nls/lang/ja.js'),
}

type Mount = typeof import('./mount')

let loading: Promise<Mount> | null = null

export function loadCode(): Promise<Mount> {
  loading ??= (async () => {
    const to = language()
    // Without them Monaco speaks English.
    if (to !== 'en') await words[to]().catch((error: unknown) => console.warn('Monaco’s words could not be loaded.', error))
    return import('./mount')
  })()
  loading.catch(() => (loading = null))
  return loading
}
