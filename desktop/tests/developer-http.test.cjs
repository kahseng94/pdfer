const assert = require('node:assert/strict')
const test = require('node:test')
const { sendRequest } = require('../developer-http.cjs')

test('sends only the explicit method, headers and body and shows the response', async (t) => {
  const mocked = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(options.method, 'POST')
    assert.equal(options.body, '{"sample":1}')
    assert.equal(options.headers.get('x-demo'), 'yes')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'manual')
    return new Response('received', { status: 201, headers: { 'x-result': 'local test' } })
  })
  const result = await sendRequest(
    {
      url: 'https://example.test/records',
      method: 'POST',
      headers: [['X-Demo', 'yes']],
      body: '{"sample":1}',
    },
    new AbortController().signal,
  )
  assert.equal(mocked.mock.callCount(), 1)
  assert.equal(result.status, 201)
  assert.equal(result.text, 'received')
  assert.ok(result.headers.some(([key, value]) => key === 'x-result' && value === 'local test'))
})

test('rejects unsupported schemes and managed headers before sending', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('Unexpected request')
  })
  const spec = { url: 'https://example.test/', method: 'GET', body: '', headers: [] }
  await assert.rejects(sendRequest({ ...spec, url: 'file:///example' }, new AbortController().signal), /HTTP/)
  await assert.rejects(
    sendRequest({ ...spec, headers: [['Cookie', 'sample']] }, new AbortController().signal),
    /managed/,
  )
  assert.equal(fetch.mock.callCount(), 0)
})
