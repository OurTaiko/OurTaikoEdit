// The one Player of an open chart, kept in step with the store and the settings. The lane preview,
// the play scene and the video dialog show the same one: its picture lives in a box that goes to
// whichever of them wants it (`show`), as the bare lane or dressed as the game's play scene.

import { Player, lyricExtensions, type LyricsFile, type PlayerState } from 'otview'
import { createStore, type StoreApi } from 'zustand/vanilla'
import { appFile } from '@/app/hit-sounds'
import { readText } from '@/app/encoding'
import { t } from '@/i18n'
import type { TaikoChart } from '@/model/types'
import { platform } from '@/platform'
import { distributionRoots } from '@/platform/distribution'
import { useSettings, type Settings } from '@/store/settings'
import type { EditorState, EditorStore } from '@/store/types'
import { palette } from '@/ui/palette'
import { figures } from './figures'

export type LaneState = {
  phase: 'opening' | 'ready' | 'failed'
  /** Why it failed. */
  error: string
  /** A chart is in the picture and it is the one the store shows. */
  shown: boolean
  player: PlayerState | null
}

const words = (error: unknown): string => (error instanceof Error && error.message ? error.message : String(error))
const colour = (hex: string): number => Number.parseInt(hex.slice(1), 16)
/** As a chart names a file: written on Windows more often than not. */
const plainName = (name: string): string => name.trim().replaceAll('\\', '/')

export class Lane {
  readonly state: StoreApi<LaneState> = createStore<LaneState>()(() => ({ phase: 'opening', error: '', shown: false, player: null }))
  player: Player | null = null
  private readonly box = document.createElement('div')
  private readonly stops: (() => void)[] = []
  private home: HTMLElement | null = null
  private gone = false
  /** The chart in the picture, and the backdrop it was opened with. */
  chart: TaikoChart | null = null
  private scene: string | null = null
  private opening: Promise<void> | null = null
  private drum = -1
  /** Counts `dress` and `undress`: a file that arrives for an earlier one is not used. */
  private dressing = 0
  private dressed = false

  constructor(private readonly store: EditorStore) {
    this.box.className = 'otp'
    void this.make()
  }

  /** Where the picture is when nothing else has it. */
  settle(home: HTMLElement): void {
    this.home = home
    if (!this.dressed) home.append(this.box)
  }

  /** Again after it failed. */
  retry(): void {
    if (this.state.getState().phase !== 'failed') return
    this.state.setState({ phase: 'opening', error: '' })
    void this.make()
  }

  private async make(): Promise<void> {
    try {
      const font = getComputedStyle(document.body).fontFamily
      this.box.replaceChildren()
      const player = await Player.create(this.box, {
        assets: appFile('otview/'),
        distributionRoot: distributionRoots(await platform().prefersMirror().catch(() => false)),
        fonts: { title: font, numbers: font, lyrics: font },
      })
      // The skin comes after the player: without it there is nothing to show, and the lane says so.
      await player.ready.catch((error: unknown) => {
        player.destroy()
        throw error
      })
      if (this.gone) return player.destroy()
      this.player = player
      this.bare(player)
      this.stops.push(
        player.onChange(() => this.changed(player)),
        this.store.subscribe((state, before) => this.follow(state, before)),
        useSettings.subscribe((settings, before) => this.set(settings, before)),
        figures.subscribe(() => this.dressed && this.stand(player)),
      )
      this.set(useSettings.getState(), null)
      const state = this.store.getState()
      player.setRoute(state.route)
      if (state.song) void player.setMusic(state.song)
      this.state.setState({ phase: 'ready', player: player.state })
      await this.bring()
      if (!this.gone) this.store.do.attachPlayer(player)
    } catch (error) {
      console.error('The lane could not be made.', error)
      if (!this.gone) this.state.setState({ phase: 'failed', error: words(error) })
    }
  }

  private changed(player: Player): void {
    const made = this.state.getState().player?.exporting === true
    this.state.setState({ player: player.state })
    // The chart was not followed while a video was made of it.
    if (made && !player.state.exporting) void this.bring()
  }

  private follow(state: EditorState, before: EditorState): void {
    const { player } = this
    if (!player) return
    if (state.route !== before.route) player.setRoute(state.route)
    if (state.song !== before.song) void player.setMusic(state.song)
    if (state.analysis !== before.analysis) void this.bring()
  }

  private set(next: Settings, before: Settings | null): void {
    const { player } = this
    if (!player) return
    const changed = (...keys: (keyof Settings)[]) => !before || keys.some((key) => next[key] !== before[key])
    if (changed('volume', 'hitVolume', 'hitSounds')) player.setVolumes({ music: next.volume, effects: next.hitVolume }, next.hitSounds)
    if (changed('spread') && !this.dressed) player.setSpread(next.spread)
    if (changed('hitSoundSet')) void this.useDrum(player, next.hitSoundSet)
  }

  private async useDrum(player: Player, set: number): Promise<void> {
    this.drum = set
    try {
      const [don, ka] = await Promise.all(
        ['don', 'ka'].map(async (name) => {
          const response = await fetch(appFile(`sounds/hitsounds/${set}/${name}.ogg`))
          if (!response.ok) throw new Error(`${response.status}`)
          return response.arrayBuffer()
        }),
      )
      if (!this.gone && this.drum === set) await player.setHitSounds({ don, ka })
    } catch (error) {
      console.warn('The hit sounds could not be loaded; the ones there before are kept.', error)
    }
  }

  /** Resolves once the picture is of the store's chart as it is now. */
  bring(): Promise<void> {
    this.opening ??= this.open().finally(() => (this.opening = null))
    return this.opening
  }

  private async open(): Promise<void> {
    for (;;) {
      const { player } = this
      const { analysis } = this.store.getState()
      const { chart } = analysis
      if (!player || this.gone) return
      if (!chart) return this.state.setState({ shown: false })
      const scene = analysis.scenePreset
      if (chart !== this.chart || scene !== this.scene) {
        try {
          await player.replace({ text: analysis.text, course: chart.course, read: chart, scene: scene ?? undefined })
        } catch (error) {
          // A video is being made of the chart that is there; it is followed again after it.
          if (words(error) === 'VIDEO_BUSY') return
          console.error('The chart could not be shown.', error)
          this.store.do.say(t('CannotPlay', words(error)))
          this.chart = chart
          this.scene = scene
          return
        }
        if (this.gone) return
        this.chart = chart
        this.scene = scene
        // The store may have sent it to a time the chart there before did not have.
        const { playhead, playing } = this.store.getState()
        if (!playing && this.store.player() === player) player.seek(playhead)
      }
      this.state.setState({ shown: true })
      if (this.store.getState().analysis === analysis) return
    }
  }

  // ---- The game's play scene

  /** The Don beside the lane and the nameplate on it, where somebody gave them. */
  private stand(player: Player): void {
    const { don, nameplate } = figures.getState()
    player.setDon(don)
    player.setNameplate(nameplate)
  }

  private bare(player: Player): void {
    this.box.style.background = palette.sunken
    player.setFraming('lane')
    player.setVisible('stage', false)
    player.setDon(null)
    player.setNameplate(null)
    player.setBackground(colour(palette.sunken))
    player.setSpread(useSettings.getState().spread)
  }

  /**
   * The picture in `host`, as the game's play scene: all of it, with the Don and the nameplate, and
   * the chart's backdrop, movie, picture and lyrics where the settings have them. Resolves once those are there, with what is to be said
   * of files that cannot be used; null when it was undressed meanwhile, or cannot be shown.
   */
  async dress(host: HTMLElement): Promise<string[] | null> {
    const asked = ++this.dressing
    this.dressed = true
    host.append(this.box)
    await this.bring()
    const { player } = this
    if (!player || asked !== this.dressing) return null
    const { playStage, playLyrics, playMovie, playPicture, movieLaneOpacity } = useSettings.getState()
    // (The player's own black.)
    this.box.style.background = ''
    player.setFraming('whole')
    player.setSpread(1)
    player.setBackground(null)
    this.stand(player)
    const { lyrics, movie, picture } = this.store.getState().analysis
    const notices: string[] = []
    if (playLyrics && lyrics.length > 0) {
      const files = await this.readLyrics(lyrics, notices)
      if (asked !== this.dressing) return null
      for (const name of player.setLyrics(files)) notices.push(t('LyricsUnknownFormat', name, lyricExtensions.join(' ')))
    }
    const [film, image] = await Promise.all([
      playMovie && movie ? this.readBeside(movie.file, 'MovieUnreadable', notices) : null,
      playPicture && picture ? this.readBeside(picture, 'PictureUnreadable', notices) : null,
    ])
    if (asked !== this.dressing) return null
    const refused = await player.setBackdrop({
      movie: film && { file: new Blob([film.bytes]), offset: movie?.offset, laneOpacity: movieLaneOpacity / 100 },
      picture: image && new Blob([image.bytes]),
    })
    if (asked !== this.dressing) return null
    if (film && refused.includes('movie')) notices.push(t('MovieUnplayable', film.name))
    if (image && refused.includes('picture')) notices.push(t('PictureUnusable', image.name))
    player.setVisible('stage', playStage)
    return notices
  }

  private async readBeside(written: string, unreadable: string, notices: string[]): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> } | null> {
    const name = plainName(written)
    try {
      const bytes = await this.store.do.readFile(name)
      if (bytes) return { name, bytes: new Uint8Array(bytes) }
      notices.push(t('MediaNotFound', name))
    } catch (error) {
      notices.push(t(unreadable, name, words(error)))
    }
    return null
  }

  private async readLyrics(names: readonly string[], notices: string[]): Promise<LyricsFile[]> {
    const files = await Promise.all(names.map((name) => this.readBeside(name, 'LyricsUnreadable', notices)))
    return files.flatMap((file) => (file ? [{ name: file.name, text: readText(file.bytes).text }] : []))
  }

  /** Back in the lane preview, as the bare lane. */
  undress(): void {
    this.dressing += 1
    this.dressed = false
    this.home?.append(this.box)
    const { player } = this
    if (!player || this.gone) return
    player.setLyrics(null)
    void player.setBackdrop(null)
    this.bare(player)
    void this.bring()
  }

  dispose(): void {
    this.gone = true
    this.dressing += 1
    for (const stop of this.stops) stop()
    if (this.player && this.store.player() === this.player) this.store.do.attachPlayer(null)
    this.player?.destroy()
    this.player = null
    this.box.remove()
  }
}

const lanes = new WeakMap<EditorStore, Lane>()

/** The open chart's lane, made when it is first asked for. */
export function laneOf(store: EditorStore): Lane {
  let lane = lanes.get(store)
  if (!lane) lanes.set(store, (lane = new Lane(store)))
  return lane
}

/** With the lane preview goes the player. */
export function closeLane(store: EditorStore): void {
  lanes.get(store)?.dispose()
  lanes.delete(store)
}
