// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HandoffContext } from '../lib/handoff'
import type { SanitizeCounts } from '../lib/hiddenData'
import { SanitizeTool } from './SanitizeTool'

const mocks = vi.hoisted(() => ({ read: vi.fn(), sanitize: vi.fn(), load: vi.fn(), cancel: vi.fn(), send: vi.fn() }))
vi.mock('../lib/api', async (original) => ({ ...await original<typeof import('../lib/api')>(), readHiddenData: mocks.read, sanitizePdf: mocks.sanitize }))
vi.mock('../lib/pdf', () => ({ closePdf: vi.fn(), formatSize: () => '1 KB' }))
vi.mock('../lib/usePdfLoader', () => ({ usePdfLoader: () => ({ load: mocks.load, cancel: mocks.cancel }) }))
vi.mock('./PageThumbnail', () => ({ PageThumbnail: () => <canvas /> }))
vi.mock('./DocumentPreview', () => ({ DocumentPreview: ({ doc, onReady }: { doc: never; onReady: (doc: never) => void }) => <button onClick={() => onReady(doc)}>Render output page</button> }))
vi.mock('./Dropzone', () => ({ Dropzone: ({ onFiles }: { onFiles: (files: File[]) => void }) => <button onClick={() => onFiles([new File(['pdf'], 'Offer.pdf', { type: 'application/pdf' })])}>Choose fixture</button> }))

let root: Root, container: HTMLDivElement
const found: SanitizeCounts = { scripts: 3, external: 0, links: 2, attachments: 1, comments: 4, metadata: 5 }
function button(text: string) {
  const match = [...container.querySelectorAll('button')].find((node) => node.textContent === text)
  if (!match) throw new Error(`Missing button: ${text}`)
  return match
}
const row = (label: string) => [...container.querySelectorAll('label')].find((node) => node.textContent?.startsWith(label))!

beforeEach(() => {
  vi.resetAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  mocks.load.mockResolvedValue({ numPages: 2 })
  mocks.read.mockResolvedValue({ counts: found, attachments: ['salaries.xlsx'] })
  mocks.sanitize.mockResolvedValue({
    file: new File(['clean'], 'Offer_clean.pdf', { type: 'application/pdf' }),
    report: { before: found, after: { ...found, scripts: 0, attachments: 0, metadata: 1, comments: 0 } },
  })
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

async function open() {
  await act(async () => root.render(<HandoffContext value={{ delivery: null, send: mocks.send }}><SanitizeTool /></HandoffContext>))
  await act(async () => button('Choose fixture').click())
}

it('shows what the PDF holds and preselects the risky kinds', async () => {
  await open()
  expect(row('Scripts and automatic actions').textContent).toContain('3 found')
  expect(row('Actions that open files').textContent).toContain('None found')
  expect(row('Attached files').textContent).toContain('salaries.xlsx')
  expect(row('Scripts').querySelector('input')!.checked).toBe(true)
  expect(row('Web links').querySelector('input')!.checked).toBe(false)
  expect(row('Comments').querySelector('input')!.checked).toBe(false)
})

it('removes the chosen kinds, reports the result, and previews before download', async () => {
  await open()
  await act(async () => row('Comments').querySelector('input')!.click())
  await act(async () => row('Actions that open files').querySelector('input')!.click())
  await act(async () => button('Preview clean copy').click())
  expect(mocks.sanitize.mock.calls[0][1]).toEqual(['scripts', 'attachments', 'metadata', 'comments'])
  const status = [...container.querySelectorAll('[role="status"]')].map((node) => node.textContent).join(' ')
  expect(status).toContain('Removed 3 scripts and automatic actions, 1 attached file, 4 metadata items, 4 comments.')
  expect(status).toContain('Still in the copy: 1 metadata item that could not be removed, 2 web links.')
  await act(async () => button('Render output page').click())
  expect(container.textContent).toContain('Download PDF')
  await act(async () => row('Web links').querySelector('input')!.click())
  expect(container.textContent).not.toContain('Download PDF')
})

it('needs at least one kind chosen', async () => {
  await open()
  for (const label of ['Scripts', 'Actions that open files', 'Attached files', 'Metadata']) await act(async () => row(label).querySelector('input')!.click())
  expect(button('Choose something to remove').disabled).toBe(true)
})
