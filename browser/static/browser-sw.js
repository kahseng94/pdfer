const prefix = 'pdfer-static-' + self.registration.scope + '-'
const assets = prefix + 'BUILD_HASH'
async function programAsset(request) {
  const cache = await caches.open(assets)
  const hit = await cache.match(request)
  if (hit && request.mode !== 'navigate') return hit
  try {
    const response = await fetch(request)
    if (response.ok && response.type === 'basic') {
      try { await cache.put(request, response.clone()) } catch { /* Retain normal operation when the cache is full. */ }
    }
    return response
  } catch (error) { if (hit) return hit; throw error }
}
self.addEventListener('install', e => e.waitUntil(self.skipWaiting()))
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith(prefix) && name !== assets) await caches.delete(name)
  await self.clients.claim()
})()))
self.addEventListener('fetch', e => {
  const request = e.request, url = new URL(request.url)
  if (url.origin !== self.location.origin || request.method !== 'GET') return
  const font = /^\/api\/fonts\/([^/]+\.ttf)$/i.exec(url.pathname)
  if (font) { e.respondWith(programAsset(new Request(new URL('fonts/' + font[1], self.registration.scope)))); return }
  if (url.pathname.startsWith('/api/')) {
    // No API data goes onto the network or into the static program cache.
    if (!/^\/api\/signatures\/[a-f\d]{32}\/image$/.test(url.pathname)) {
      e.respondWith(Response.json({ detail: 'Open this tool in the browser workspace.' }, { status: 404 })); return
    }
    e.respondWith((async () => {
      const client = await self.clients.get(e.clientId)
      if (!client) return new Response(null, { status: 404 })
      const channel = new MessageChannel()
      return await new Promise(resolve => {
        const timer = setTimeout(() => { channel.port1.close(); resolve(new Response(null, { status: 504 })) }, 15000)
        channel.port1.onmessage = event => {
          clearTimeout(timer); channel.port1.close()
          const data = event.data
          resolve(new Response(data.body ?? null, { status: data.status, headers: { 'Content-Type': data.contentType || 'application/octet-stream', 'Cache-Control': 'no-store' } }))
        }
        client.postMessage({ kind: 'pdfer-signature-image', path: url.pathname }, [channel.port2])
      })
    })())
    return
  }
  if (!url.href.startsWith(self.registration.scope)) return
  const path = url.href.slice(self.registration.scope.length).split(/[?#]/)[0]
  if (!/^(?:$|(?:index\.html|favicon\.svg|catalog\.json|developer\.json|fonts\.json|capabilities\.json)$|(?:assets|fonts|engine)\/)/.test(path)) return
  e.respondWith(programAsset(request))
})
