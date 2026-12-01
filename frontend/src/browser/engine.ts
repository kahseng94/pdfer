/** Transport for the isolated document engine. Only the immutable program image is fetched. */
type GuestResult = { id: number; status: number; headers: [string, string][]; body: ArrayBuffer }
type Job = { id: number; request: Request; resolve: (value: Response) => void; reject: (error: unknown) => void; cancel: () => void }
export class BrowserEngine {
  private worker: Worker | null = null
  private ready = false
  private nextId = 0
  private active: Job | null = null
  private queue: Job[] = []
  private bootTimer: ReturnType<typeof setTimeout> | undefined
  private log = ''
  private readonly workerUrl: URL
  private readonly progress: (stage: string, bytes: number) => void
  private bytes = 0
  private stage = ''
  private warmed = false
  constructor(url: URL, progress: (stage: string, bytes: number) => void) {
    this.workerUrl = url; this.progress = progress
  }
  fetch(request: Request): Promise<Response> {
    request.signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      const job: Job = { id: ++this.nextId, request, resolve, reject, cancel: () => this.cancel(job) }
      request.signal.addEventListener('abort', job.cancel, { once: true })
      this.queue.push(job); this.pump()
    })
  }
  private cleanup(job: Job) { job.request.signal.removeEventListener('abort', job.cancel) }
  private cancel(job: Job) {
    this.cleanup(job)
    job.reject(job.request.signal.reason)
    if (this.active === job) { this.stop(); this.active = null }
    else {
      this.queue = this.queue.filter(other => other !== job)
      if (!this.queue.length && !this.active && !this.ready) this.stop()
    }
    this.pump()
  }
  private stop() {
    clearTimeout(this.bootTimer); this.worker?.terminate(); this.worker = null; this.ready = false; this.log = ''
    this.bytes = 0; this.stage = ''; this.warmed = false; this.progress('', 0)
  }
  private fail(reason: string) {
    const jobs = this.active ? [this.active, ...this.queue] : this.queue
    this.active = null; this.queue = []; this.stop()
    for (const job of jobs) { this.cleanup(job); job.reject(new Error(reason)) }
  }
  private start() {
    if (!window.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') {
      this.fail('The static host must enable cross-origin isolation for the local document engine.'); return
    }
    const worker = new Worker(this.workerUrl, { type: 'module', name: 'pdfer-local-engine' })
    this.worker = worker
    this.stage = 'Loading the local document engine'; this.progress(this.stage, 0)
    this.bootTimer = setTimeout(() => this.fail('The browser document engine could not start.' + (this.log ? ' ' + this.log : '')), 10 * 60 * 1000)
    worker.onerror = e => { if (this.worker === worker) this.fail(e.message || 'The browser document engine stopped.') }
    worker.onmessage = e => {
      if (worker !== this.worker) return
      const msg = e.data
      if (msg.kind === 'progress') {
        if (typeof msg.bytes === 'number') this.bytes = msg.bytes
        if (!this.ready && msg.stage) this.stage = 'Starting the local document engine'
        if (!this.warmed) this.progress(this.stage, this.bytes)
        return
      }
      if (msg.kind === 'log') { this.log = msg.message; return }
      if (msg.kind === 'failure') { this.fail(msg.message); return }
      if (msg.kind === 'ready') { clearTimeout(this.bootTimer); this.ready = true; this.stage = 'Opening document tools'; this.progress(this.stage, this.bytes); this.pump(); return }
      const job = this.active
      if (!job || msg.id !== job.id) return
      this.active = null; this.cleanup(job); this.warmed = true; this.progress('', 0)
      if (msg.kind === 'result') {
        const reply = msg as GuestResult
        job.resolve(new Response([204, 205, 304].includes(reply.status) ? null : reply.body, { status: reply.status, headers: reply.headers }))
      } else job.reject(new Error(msg.message || 'The document operation failed.'))
      this.pump()
    }
    worker.postMessage({ kind: 'boot' })
  }
  private pump() {
    if (this.active || !this.queue.length) return
    if (!this.worker) { try { this.start() } catch (e) { this.fail((e as Error).message) } return }
    if (!this.ready) return
    const job = this.queue.shift()!
    this.active = job
    void (async () => {
      try {
        const request = job.request, path = new URL(request.url), body = await request.arrayBuffer()
        if (this.active !== job) return
        if (body.byteLength > 1024 ** 3 - 65536) throw new Error('Use a request smaller than 1 GiB.')
        this.worker!.postMessage({ kind: 'request', id: job.id, path: path.pathname + path.search, method: request.method, headers: [...request.headers], body }, [body])
      } catch (e) {
        if (this.active !== job) return
        this.cleanup(job); this.active = null; job.reject(e); this.pump()
      }
    })()
  }
}
