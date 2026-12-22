// The game's hit sound sets by name, and a don and a ka of one to hear.

/** A file of the app itself: beside index.html, or at its <base> (the CDN) inside the website. */
export const appFile = (path: string) => new URL(path, document.baseURI).href

let names: Promise<string[]> | null = null

export function hitSoundNames(): Promise<string[]> {
  names ??= fetch(appFile('sounds/hitsounds/neiro_list.txt'))
    .then(async (response) => {
      if (!response.ok) throw new Error(`${response.status}`)
      return (await response.text()).split('\n').map((line) => line.trim()).filter(Boolean)
    })
    .catch((error: unknown) => {
      names = null
      throw error
    })
  return names
}

let playing: { sounds: HTMLAudioElement[]; second: ReturnType<typeof setTimeout> } | null = null

export async function hearHitSounds(set: number, volume: number): Promise<void> {
  if (playing) {
    clearTimeout(playing.second)
    for (const sound of playing.sounds) sound.pause()
  }
  const [don, ka] = ['don', 'ka'].map((name) => {
    const sound = new Audio(appFile(`sounds/hitsounds/${set}/${name}.ogg`))
    sound.preload = 'auto'
    sound.volume = volume
    return sound
  })
  playing = { sounds: [don, ka], second: setTimeout(() => void ka.play().catch((error: unknown) => console.warn('No hit sound', error)), 350) }
  await don.play()
}
