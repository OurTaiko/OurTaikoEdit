// Workers of a build whose files are on another origin: inside net.ourtaiko.org the page is the
// site's and everything else the CDN's (<base>), and a browser starts a worker only from the
// page's own origin. One that is elsewhere is started from a blob that imports it: its own URL,
// and with it all it loads, stays the CDN's (which answers with CORS). Done here, once, because
// libraries make workers by themselves (Monaco, ffmpeg).

/** The script that stands in for a worker's file, or null when it can be started as it is. */
export function standIn(address: string, page: string, module: boolean): string | null {
  const url = new URL(address, page)
  if (url.origin === new URL(page).origin || url.protocol === 'blob:' || url.protocol === 'data:') return null
  return module ? `import ${JSON.stringify(url.href)}` : `importScripts(${JSON.stringify(url.href)})`
}

export function allowWorkersFromElsewhere(): void {
  if (typeof Worker === 'undefined') return
  const Native = globalThis.Worker
  globalThis.Worker = class extends Native {
    constructor(address: string | URL, options?: WorkerOptions) {
      const absolute = new URL(address, document.baseURI).href
      const script = standIn(absolute, location.href, options?.type === 'module')
      // The blob's address is not taken back: when the worker has read it cannot be told.
      super(script === null ? absolute : URL.createObjectURL(new Blob([script], { type: 'text/javascript' })), options)
    }
  }
}
