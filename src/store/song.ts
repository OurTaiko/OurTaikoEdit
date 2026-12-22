// The chart's song, decoded for the waveform. OGG, MP3, WAV and whatever else the browser reads;
// Ogg Vorbis also where it does not (Safari), with the decoder OTView plays it with.

/** Throws when it is no sound that can be read. Takes a copy: the bytes stay the caller's. */
export async function decodeSong(bytes: ArrayBuffer): Promise<AudioBuffer> {
  // Only its decoder is used: no device is opened, so none has to be let go or asked for.
  const context = new OfflineAudioContext(1, 1, 48000)
  try {
    return await context.decodeAudioData(bytes.slice(0))
  } catch (error) {
    const { decodeOgg, isOgg } = await import('otview')
    const song = isOgg(bytes) ? await decodeOgg(bytes.slice(0)) : null
    if (!song) throw error
    return song
  }
}
