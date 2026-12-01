// @vitest-environment happy-dom
import { expect, it, afterEach } from 'vitest'
import type { DevTool } from '../developer/types'
import {
  accepts,
  applyTheme,
  changePreferences,
  discover,
  libraryEntries,
  nativeEntries,
  preferences,
  record,
} from './discovery'

afterEach(() => localStorage.clear())
it('indexes both libraries, matches file extensions and ranks recent and frequent tools independently', () => {
  const tool: DevTool = {
    id: 'photo-lab',
    name: 'Photo lab',
    group: 'Images',
    fields: [
      {
        kind: 'file',
        accept: 'image/*,.heic',
        key: 'pic',
        label: 'Picture',
        default: '',
        options: [],
        hint: '',
      },
    ],
    action: 'Go',
    hint: '',
    live: false,
    refresh: 0,
  }
  const [a, b] = [
    ...libraryEntries([tool], 'catalog'),
    ...libraryEntries([{ ...tool, id: 'photo-tags', name: 'Photo tags' }], 'developer'),
  ]
  expect(accepts(new File([], 'TEST.HEIC'), a)).toBe(true)
  expect(accepts(new File([], 'test.pdf', { type: 'application/pdf' }), a)).toBe(false)
  const usage = [
    { key: a.key, at: 5, count: 8 },
    { key: b.key, at: 8, count: 2 },
  ]
  expect(discover([a, b], 'photo', 'Image', 'Recent', usage)[0]).toBe(b)
  expect(discover([a, b], 'photo', 'Image', 'Popular', usage)[0]).toBe(a)
  expect(discover([...nativeEntries, a, b], 'photo', 'PDF', 'Recent', usage)).not.toContain(a)
})
it('keeps ordered history and favorites across remounts and applies explicit appearance', () => {
  record('catalog:csv-studio')
  record('native:merge')
  record('catalog:csv-studio')
  changePreferences((p) => ({ ...p, favorites: ['catalog:csv-studio'], theme: 'Dark' }))
  expect(preferences().history.map((x) => [x.key, x.count])).toEqual([
    ['catalog:csv-studio', 2],
    ['native:merge', 1],
  ])
  expect(preferences().favorites).toEqual(['catalog:csv-studio'])
  applyTheme(preferences().theme)
  expect(document.documentElement.dataset.theme).toBe('dark')
  applyTheme('Light')
  expect(document.documentElement.dataset.theme).toBe('light')
})
