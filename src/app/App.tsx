import { useEffect } from 'react'
import { t as now, useLanguage, useT } from '@/i18n'
import { TipProvider } from '@/ui'
import { Boundary } from './boundary'
import { SettingsDialog } from './dialogs/SettingsDialog'
import { Logo } from './logo'
import { part } from './part'
import { ProjectsScene } from './ProjectsScene'
import { useApp } from './state'

// The code editor and the player come with the first chart that is opened.
const EditorScene = part(() => import('./EditorScene').then((module) => module.EditorScene), <Opening />)
const TranscodeView = part(() => import('@/media').then((module) => module.TranscodeView))

export function App({ embedded = false }: { embedded?: boolean }) {
  const { scene, transcode, settings, dialogs } = useApp()
  const language = useLanguage()
  const title = scene.kind === 'editor' ? scene.chart.store.getState().projectName : scene.kind === 'opening' ? scene.name : null
  useEffect(() => {
    document.documentElement.lang = language === 'zh' ? 'zh-Hans' : language
  }, [language])
  useEffect(() => {
    document.title = title ? `${title} — OurTaikoEdit` : 'OurTaikoEdit'
  }, [title])
  return (
    <TipProvider delay={500}>
      <Boundary name="OurTaikoEdit">
        {/* Inside the website there are no projects to show: its page has a chart to hand over. */}
        {scene.kind === 'editor' ? <EditorScene chart={scene.chart} /> : scene.kind === 'opening' || embedded ? <Opening /> : <ProjectsScene />}
      </Boundary>
      {transcode ? (
        <Boundary name={now('TranscodeTitle')} onClose={() => useApp.setState({ transcode: null })}>
          <TranscodeView request={transcode} onClose={() => useApp.setState({ transcode: null })} />
        </Boundary>
      ) : null}
      {settings ? <SettingsDialog onClose={() => useApp.setState({ settings: false })} /> : null}
      {dialogs.map(({ id, draw }) => (
        <div key={id} className="contents">
          {draw()}
        </div>
      ))}
    </TipProvider>
  )
}

function Opening() {
  const t = useT()
  return (
    <div role="status" className="flex h-full flex-col items-center justify-center gap-4 text-muted">
      <Logo size={36} />
      {t('Opening')}
    </div>
  )
}
