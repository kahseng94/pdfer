// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { BrowserEngine } from './engine'

class Machine {
  static instances: Machine[] = []
  onmessage?: (event: { data: unknown }) => void
  messages: { kind: string; id?: number }[] = []
  terminated = false
  constructor() { Machine.instances.push(this) }
  postMessage(message: { kind: string; id?: number }) { this.messages.push(message) }
  terminate() { this.terminated = true }
  emit(data: unknown) { this.onmessage?.({ data }) }
}
afterEach(() => { vi.unstubAllGlobals(); Machine.instances.length = 0 })
function setup() {
  vi.stubGlobal('crossOriginIsolated', true); vi.stubGlobal('Worker', Machine)
  return new BrowserEngine(new URL('https://example.test/engine.js'), () => {})
}
const url = 'https://example.test/api/fonts'
it('serializes requests and accepts a bodyless response', async () => {
  const engine = setup()
  const first = engine.fetch(new Request(url))
  const second = engine.fetch(new Request(url, { method: 'DELETE' }))
  const machine = Machine.instances[0]
  expect(machine.messages).toEqual([{ kind: 'boot' }])
  machine.emit({ kind: 'ready' })
  await vi.waitFor(() => expect(machine.messages[1]?.id).toBe(1))
  machine.emit({ kind: 'result', id: 1, status: 200, headers: [['content-type','text/plain']], body: new TextEncoder().encode('ok').buffer })
  expect(await (await first).text()).toBe('ok')
  await vi.waitFor(() => expect(machine.messages[2]?.id).toBe(2))
  machine.emit({ kind: 'result', id: 2, status: 204, headers: [], body: new ArrayBuffer(0) })
  expect((await second).status).toBe(204)
})
it('releases a canceled cold start and retries with a fresh worker', async () => {
  const engine = setup(), cancel = new AbortController()
  const pending = engine.fetch(new Request(url, { signal: cancel.signal }))
  cancel.abort()
  await expect(pending).rejects.toBeTruthy()
  expect(Machine.instances[0].terminated).toBe(true)
  const retry = engine.fetch(new Request(url))
  expect(Machine.instances.length).toBe(2)
  Machine.instances[1].emit({ kind: 'failure', message: 'Guest failed to start' })
  await expect(retry).rejects.toThrow('Guest failed to start')
})
