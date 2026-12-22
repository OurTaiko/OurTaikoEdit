import { useCallback, useEffect, useRef, useState } from 'react'
import { useLanguage, useT } from '@/i18n'
import { useEditorStore } from '@/store/editor'
import { useSettings } from '@/store/settings'
import { Button } from '@/ui'
import { loadCode } from './load'
import type { MountedCode } from './mount'

/** The chart's code, in Monaco; it fills its parent. */
export function CodeEditor() {
  const t = useT()
  const language = useLanguage()
  const store = useEditorStore()
  const fontSize = useSettings((s) => s.fontSize)
  const wordWrap = useSettings((s) => s.wordWrap)
  const showHints = useSettings((s) => s.showHints)
  const element = useRef<HTMLDivElement>(null)
  const [code, setCode] = useState<MountedCode | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let gone = false
    let mounted: MountedCode | null = null
    setFailed(null)
    loadCode().then(
      ({ mountCode }) => {
        if (gone || !element.current) return
        mounted = mountCode(element.current, store, useSettings.getState())
        setCode(mounted)
      },
      (error: unknown) => {
        if (!gone) setFailed(error instanceof Error ? error.message : String(error))
      },
    )
    return () => {
      gone = true
      mounted?.dispose()
      setCode(null)
    }
  }, [store, attempt])

  useEffect(() => code?.look({ fontSize, wordWrap, showHints }), [code, fontSize, wordWrap, showHints])
  useEffect(() => code?.words(), [code, language])

  const again = useCallback(() => setAttempt((n) => n + 1), [])
  return (
    <div className="relative h-full min-h-0 w-full min-w-0 bg-base" aria-busy={!code && !failed}>
      {/* The class has the theme’s colours: Monaco puts its context menu beside the editor, not in it. */}
      <div ref={element} className="monaco-component absolute inset-0" />
      {failed && (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-text">{t('CodeFailed')}</p>
          <p className="max-w-full break-words text-faint">{failed}</p>
          <Button onClick={again}>{t('CodeAgain')}</Button>
        </div>
      )}
    </div>
  )
}
