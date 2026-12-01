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
test('passes SVG references as image sources for Markdown badges and diagrams', async t => {
  const source = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><circle r="1"/></svg>'
  t.mock.method(globalThis, 'fetch', async () => new Response(source, { headers: { 'content-type': 'image/svg+xml;charset=utf-8' } }))
  const data = await markdownImage('https://example.test/badge.svg', new AbortController().signal)
  assert.equal(data, 'data:image/svg+xml;base64,' + Buffer.from(source).toString('base64'))
})
