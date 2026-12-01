import { createRequire } from 'node:module'
import { afterEach, expect, it, vi } from 'vitest'

// Use the same release WASM as the browser, located on disk by Node's Emscripten loader.
vi.mock('@jitl/quickjs-wasmfile-release-sync/wasm?url', () => ({
  default: createRequire(import.meta.url).resolve('@jitl/quickjs-wasmfile-release-sync/wasm'),
}))
afterEach(() => vi.unstubAllGlobals())

it('executes JavaScript in an isolated realm and sends DOM events to the same realm', async () => {
  const send = vi.fn()
  const worker = {
    postMessage: send,
    onmessage: undefined as undefined | ((e: { data: unknown }) => Promise<void>),
  }
  vi.stubGlobal('self', worker)
  await import('./sandbox.worker')
  await worker.onmessage!({ data: { op: 'run', code: 'console.log(typeof fetch, typeof process); 4 * 5' } })
  expect(send.mock.lastCall?.[0]).toEqual({ text: 'undefined undefined\n20' })
  await worker.onmessage!({
    data: {
      op: 'run',
      html: '<html><body><button>Count 0</button></body></html>',
      code: "let n=0; document.querySelector('button').addEventListener('click',e=>e.target.textContent='Count '+ ++n)",
    },
  })
  const html = send.mock.lastCall?.[0].html as string
  expect(html).toContain('Count 0')
  const node = Number(html.match(/<button data-preview-node="(\d+)"/)![1])
  await worker.onmessage!({ data: { op: 'event', node, kind: 'click' } })
  expect(send.mock.lastCall?.[0].html).toContain('Count 1')
})

it('matches captures, escapes literals and handles zero-length matches', async () => {
  const send = vi.fn()
  const worker = { postMessage: send, onmessage: undefined as undefined | ((e: { data: unknown }) => void) }
  vi.stubGlobal('self', worker)
  await import('./regex.worker')
  worker.onmessage!({
    data: {
      id: 'regex-match-extractor',
      values: { input: 'a=1 b=2', pattern: '(?<key>\\w+)=\\d+', flags: 'g', capture: 'key' },
    },
  })
  expect(send.mock.lastCall?.[0]).toEqual({ text: 'a\nb' })
  worker.onmessage!({
    data: { id: 'regex-tester', values: { input: 'ab', pattern: '(?=.)', flags: 'g', replacement: '|' } },
  })
  expect(send.mock.lastCall?.[0].text).toBe('|a|b')
  worker.onmessage!({ data: { id: 'regex-escape', values: { input: '{a}[b].*' } } })
  expect(send.mock.lastCall?.[0].text).toBe('\\{a\\}\\[b\\]\\.\\*')
})
