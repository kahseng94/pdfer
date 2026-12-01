import type { Runner } from '../../types'

type Reply = { status: number; statusText: string; headers: string[][]; text: string; ms: number }
type RequestSpec = { url: string; method: string; headers: [string, string][]; body: string }
type Bridge = {
  developerRequest(id: string, request: RequestSpec): Promise<Reply>
  cancelDeveloperRequest(id: string): Promise<void>
}
const limit = 2 * 1024 * 1024

async function webRequest(spec: RequestSpec, signal: AbortSignal): Promise<Reply> {
  const start = performance.now()
  const response = await fetch(spec.url, {
    method: spec.method,
    headers: spec.headers,
    body: spec.body || undefined,
    credentials: 'omit',
    mode: 'cors',
    redirect: 'manual',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  })
  if (response.type === 'opaqueredirect')
    throw new Error('The server redirected this request. Enter the destination URL to inspect it.')
  const reader = response.body?.getReader()
  let bytes = 0,
    text = ''
  const decoder = new TextDecoder()
  if (reader)
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.length
        if (bytes > limit) {
          await reader.cancel()
          throw new Error('Response exceeds the 2 MiB display limit.')
        }
        text += decoder.decode(value, { stream: true })
      }
      text += decoder.decode()
    } finally {
      reader.releaseLock()
    }
  const headers: string[][] = []
  response.headers.forEach((v, k) => headers.push([k, v]))
  return {
    status: response.status,
    statusText: response.statusText,
    headers,
    text,
    ms: Math.round(performance.now() - start),
  }
}
export const runners: Record<string, Runner> = {
  'http-client': async (v, _files, signal) => {
    const url = new URL(v.url)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new Error('Use an HTTP(S) URL without embedded credentials.')
    const headers: [string, string][] = []
    for (const line of v.headers.split(/\r?\n/).filter((s) => s.trim())) {
      const i = line.indexOf(':')
      if (i < 1) throw new Error('Use one Name: value header per line.')
      headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()])
    }
    if (v.body && ['GET', 'HEAD'].includes(v.method))
      throw new Error('GET and HEAD requests cannot have a body.')
    const spec = { url: url.href, method: v.method, headers, body: v.body }
    const bridge = window.pdferDesktop as unknown as Bridge | undefined
    const id = crypto.randomUUID()
    const cancel = () => {
      void bridge?.cancelDeveloperRequest(id).catch(() => {})
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const r = bridge?.developerRequest
        ? await bridge.developerRequest(id, spec)
        : await webRequest(spec, signal)
      return {
        text: r.text,
        columns: ['Response', 'Value'],
        rows: [['Status', r.status + ' ' + r.statusText], ['Elapsed', r.ms + ' ms'], ...r.headers],
      }
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  },
}
