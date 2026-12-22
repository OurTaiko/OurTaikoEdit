import { createRoot } from 'react-dom/client'
import { App } from '@/app/App'
import { listenToOutside, unsavedWork } from '@/app/open'
import { isEmbedded, listenToPage } from '@/embed'
import { platform } from '@/platform'
import { allowWorkersFromElsewhere } from '@/platform/browser/workers'
import { loadSettings } from '@/store/settings'
import './styles.css'

allowWorkersFromElsewhere()
await loadSettings()

const embedded = isEmbedded()
createRoot(document.getElementById('root')!).render(<App embedded={embedded} />)
platform().onLeave(unsavedWork)
if (embedded) listenToPage()
else listenToOutside()
