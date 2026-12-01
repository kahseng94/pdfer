/** Fetch an explicitly enabled Markdown picture without cookies, referrers or app credentials. */
const MAX_BYTES = 16 * 1024 * 1024
const IMAGE_TYPES = new Set(['image/svg+xml', 'image/vnd.microsoft.icon', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'image/x-icon'])

async function markdownImage(source, signal) {
  let url = new URL(source)
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(15000)])
  for (let step = 0; step <= 5; step++) {
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new Error('Choose a web image address without embedded credentials.')
    const response = await fetch(url, { redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer', signal: timeout, headers: { accept: [...IMAGE_TYPES].join(', ') } })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel()
      const next = response.headers.get('location')
      if (!next) throw new Error('The image redirect has no destination.')
      url = new URL(next, url)
      continue
    }
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    if (!response.ok || !response.body || !IMAGE_TYPES.has(type)) {
      await response.body?.cancel()
      throw new Error('The image host did not return a supported picture.')
    }
    const chunks = []
    let size = 0
    const reader = response.body.getReader()
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.length
        if (size > MAX_BYTES) { await reader.cancel(); throw new Error('Use a web picture of up to 16 MiB.') }
        chunks.push(Buffer.from(value))
      }
    } finally { reader.releaseLock() }
    return 'data:' + type + ';base64,' + Buffer.concat(chunks).toString('base64')
  }
  throw new Error('The image host redirected too many times.')
}
module.exports = { markdownImage }
