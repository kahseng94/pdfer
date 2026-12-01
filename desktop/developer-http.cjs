const LIMIT = 2 * 1024 * 1024
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])

async function sendRequest(input, signal) {
  const url = new URL(input.url)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Enter an HTTP(S) URL without embedded credentials.')
  if (!METHODS.has(input.method)) throw new Error('Unsupported HTTP method.')
  if (typeof input.body !== 'string' || Buffer.byteLength(input.body) > LIMIT)
    throw new Error('Use a body of at most 2 MiB.')
  const headers = new Headers(input.headers)
  for (const name of headers.keys()) {
    if (
      /^(host|cookie|content-length|transfer-encoding|connection|upgrade|proxy-.*|sec-.*|x-pdfer-token)$/i.test(
        name,
      )
    )
      throw new Error('This header is managed by the client: ' + name)
  }
  const started = performance.now()
  const response = await fetch(url, {
    method: input.method,
    headers,
    body: input.body || undefined,
    redirect: 'manual',
    credentials: 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  })
  const chunks = []
  let bytes = 0
  if (response.body) {
    const reader = response.body.getReader()
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        bytes += value.length
        if (bytes > LIMIT) {
          await reader.cancel()
          throw new Error('Response exceeds the 2 MiB display limit.')
        }
        chunks.push(Buffer.from(value))
      }
    } finally {
      reader.releaseLock()
    }
  }
  return {
    status: response.status,
    statusText: response.statusText,
    headers: Array.from(response.headers),
    text: Buffer.concat(chunks).toString('utf8'),
    ms: Math.round(performance.now() - started),
  }
}
module.exports = { sendRequest }
