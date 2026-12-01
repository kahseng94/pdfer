import { BrowserEngine } from './engine'
import { browserSignatures } from './signatures'

export async function installBrowserRuntime() {
  const base = new URL('./', document.baseURI)
  const nativeFetch = globalThis.fetch.bind(globalThis)
  let notice: HTMLElement | undefined
  const engine = new BrowserEngine(new URL('engine/engine-worker.js', base), (stage, bytes) => {
    if (!stage) { notice?.remove(); notice = undefined; return }
    if (!notice) {
      notice = document.createElement('aside')
      notice.setAttribute('role', 'status')
      notice.className = 'fixed right-4 bottom-4 z-50 max-w-xs rounded-lg border bg-white px-4 py-3 text-sm text-zinc-900 shadow dark:bg-zinc-900 dark:text-zinc-100'
      document.body.append(notice)
    }
    notice.textContent = stage + (bytes ? ' · ' + Math.round(bytes / 1048576) + ' MiB of system files read' : '…')
  })
  const catalogs: Record<string, string> = { '/api/catalog/tools': 'catalog.json', '/api/developer/tools': 'developer.json', '/api/fonts': 'fonts.json' }
  let capabilities: Promise<Record<string, unknown>> | undefined
  async function local(req: Request) {
    const pathname = new URL(req.url).pathname
    try {
      if (req.method === 'GET' && Object.hasOwn(catalogs, pathname)) return await nativeFetch(new URL(catalogs[pathname], base), { signal: req.signal })
      if (req.method === 'GET' && (pathname === '/api/office/status' || pathname === '/api/ocr/status')) {
        const ocr = pathname === '/api/ocr/status'
        const engineName = new URL(req.url).searchParams.get('engine')
        if (!ocr || !engineName || engineName === 'tesseract') {
          capabilities ??= nativeFetch(new URL('capabilities.json', base)).then(r => r.ok ? r.json() : {}).catch(() => ({}))
          const status = (await capabilities)[ocr ? 'ocr' : 'office']
          req.signal.throwIfAborted()
          if (status) return Response.json(status)
        }
      }
      const font = /^\/api\/fonts\/([^/]+\.ttf)$/i.exec(pathname)
      if (font && req.method === 'GET') return nativeFetch(new URL('fonts/' + font[1], base), { signal: req.signal })
      if (pathname.startsWith('/api/signatures') || pathname.startsWith('/api/workspace/signatures')) {
        const stored = await browserSignatures(req, r => engine.fetch(r))
        if (stored) return stored
      }
      return await engine.fetch(req)
    } catch (e) {
      req.signal.throwIfAborted()
      return Response.json({ detail: (e as Error).message || 'Could not run this operation on this device.' }, { status: 503 })
    }
  }
  globalThis.fetch = (source, init) => {
    const url = new URL(source instanceof Request ? source.url : source, document.baseURI)
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return nativeFetch(source, init)
    return local(new Request(source instanceof Request ? source : url, init))
  }
  if (!('serviceWorker' in navigator)) return
  // The browser loads native <img src="/api/signatures/.../image"> requests through the worker.
  navigator.serviceWorker.addEventListener('message', e => {
    const p = e.ports[0], data = e.data
    if (!p || data?.kind !== 'pdfer-signature-image' || !/^\/api\/signatures\/[a-f\d]{32}\/image$/.test(data.path)) return
    void local(new Request(new URL(data.path, location.origin))).then(async response => {
      const body = await response.arrayBuffer()
      p.postMessage({ body, status: response.status, contentType: response.headers.get('content-type') }, [body])
    }).catch(() => p.postMessage({ status: 503 }))
  })
  try {
    await navigator.serviceWorker.register(new URL('browser-sw.js', base), { scope: base.pathname })
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) await new Promise<void>(resolve => {
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true })
      setTimeout(resolve, 1500)
    })
  } catch { /* Regular API fetches still use the browser engine. */ }
}
