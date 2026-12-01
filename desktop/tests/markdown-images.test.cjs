const test = require('node:test')
const assert = require('node:assert/strict')
const { markdownImage } = require('../markdown-images.cjs')
test('returns picture bytes for a redirected web image without local credentials', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.credentials, 'omit')
    assert.equal(options.referrerPolicy, 'no-referrer')
    if (url.pathname === '/first') return new Response(null, { status: 302, headers: { location: '/picture' } })
    return new Response(Uint8Array.of(137, 80, 78, 71), { headers: { 'content-type': 'image/png' } })
  })
  assert.equal(await markdownImage('https://example.test/first', new AbortController().signal), 'data:image/png;base64,iVBORw==')
})
test('rejects non-image replies, credentials and file URLs', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('no picture', { headers: { 'content-type': 'text/html' } }))
  for (const url of ['https://example.test/', 'file:///tmp/photo', 'https://user@example.test/photo']) await assert.rejects(markdownImage(url, new AbortController().signal))
})
