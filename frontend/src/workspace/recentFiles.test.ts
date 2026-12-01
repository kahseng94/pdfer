// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { Blob as NodeBlob } from 'node:buffer'
import { afterEach, expect, it, vi } from 'vitest'
import { clearRecent, listRecent, remember, reopen } from './recentFiles'

// IndexedDB uses the host structured clone, which recognizes native Blob instances.
afterEach(async () => {
  await clearRecent()
  vi.unstubAllGlobals()
})
it('stores file metadata by default and can reopen an opted-in exact copy', async () => {
  vi.stubGlobal(
    'File',
    class extends NodeBlob {
      name: string
      lastModified: number
      constructor(parts: BlobPart[], name: string, options: FilePropertyBag = {}) {
        super(parts as ConstructorParameters<typeof NodeBlob>[0], options)
        this.name = name
        this.lastModified = options.lastModified ?? 0
      }
    },
  )
  const f = new File(['a,b\n1,2'], 'sample.csv', { type: 'text/csv', lastModified: 123 })
  await remember(f, 'native:sheet-view', false)
  const [meta] = await listRecent()
  expect(meta.name).toBe(f.name)
  expect(await reopen(meta.id)).toBeUndefined()
  await remember(f, 'catalog:csv-studio', true)
  const [retained] = await listRecent()
  expect(retained.retained).toBe(true)
  expect(retained.copyBytes).toBe(f.size)
  expect(await (await reopen(retained.id))?.text()).toBe('a,b\n1,2')
  await clearRecent(true)
  expect((await listRecent())[0].copyBytes).toBe(0)
  expect(await reopen(retained.id)).toBeUndefined()
  await clearRecent()
  expect(await listRecent()).toEqual([])
})
