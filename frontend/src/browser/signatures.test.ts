import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { browserSignatures } from './signatures'

it('retains the returned signature PNG across requests and requires the workspace clear header', async () => {
  const entry = { id: '0'.repeat(32), name: 'Test', width: 1, height: 1, created_at: '2026-01-01' }
  const endpoint = (path: string, init?: RequestInit) => new Request('https://example.test/api/' + path, init)
  const call = async (r: Request) => r.method === 'POST' ? Response.json(entry, { status: 201 }) : new Response('png', { headers: { 'content-type': 'image/png' } })
  expect((await browserSignatures(endpoint('signatures', { method: 'POST' }), call))?.status).toBe(201)
  expect(await (await browserSignatures(endpoint('signatures'), call))?.json()).toEqual([entry])
  expect(await (await browserSignatures(endpoint('signatures/' + entry.id + '/image'), call))?.text()).toBe('png')
  expect(await (await browserSignatures(endpoint('workspace/signatures/usage'), call))?.json()).toEqual({ count: 1, bytes: 3 })
  expect((await browserSignatures(endpoint('workspace/signatures', { method: 'DELETE' }), call))?.status).toBe(400)
  expect((await browserSignatures(endpoint('workspace/signatures', { method: 'DELETE', headers: { 'x-pdfer-confirm': 'erase-local-data' } }), call))?.status).toBe(204)
})
