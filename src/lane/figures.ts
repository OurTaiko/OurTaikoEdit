// The Don and the nameplate of the play scene and of videos. The player only has their places
// (OTView's Don and Nameplate), and the editor makes neither: whoever has them gives them here
// (net.ourtaiko.org around the editor, see src/embed). Without anyone, the scene is without them.

import type { Don, Nameplate } from 'otview'
import { createStore } from 'zustand/vanilla'

export type Figures = { don: Don | null; nameplate: Nameplate | null }

export const figures = createStore<Figures>()(() => ({ don: null, nameplate: null }))
