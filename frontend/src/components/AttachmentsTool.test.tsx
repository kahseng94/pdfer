// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HandoffContext } from '../lib/handoff'
import type { Attachment } from '../lib/hiddenData'
import { AttachmentsTool } from './AttachmentsTool'

const mocks = vi.hoisted(() => ({ read: vi.fn(), extract: vi.fn(), edit: vi.fn(), save: vi.fn(), load: vi.fn(), cancel: vi.fn(), send: vi.fn() }))
vi.mock('../lib/api', async (original) => ({ ...await original<typeof import('../lib/api')>(), readAttachments: mocks.read, extractAttachments: mocks.extract, editAttachments: mocks.edit, saveFile: mocks.save }))
vi.mock('../lib/pdf', () => ({ closePdf: vi.fn(), formatSize: (n: number) => `${n} B` }))
vi.mock('../lib/usePdfLoader', () => ({ usePdfLoader: () => ({ load: mocks.load, cancel: mocks.cancel }) }))
vi.mock('./DocumentPreview', () => ({ DocumentPreview: ({ doc, onReady }: { doc: never; onReady: (doc: never) => void }) => <button onClick={() => onReady(doc)}>Render output page</button> }))
vi.mock('./Dropzone', () => ({ Dropzone: ({ onFiles }: { onFiles: (files: File[]) => void }) => <button onClick={() => onFiles([new File(['pdf'], 'Invoice.pdf', { type: 'application/pdf' })])}>Choose fixture</button> }))

let root: Root, container: HTMLDivElement
const attachment = (id: string, name: string, extra: Partial<Attachment> = {}): Attachment => ({ id, name, description: null, page: null, size: 12, readable: true, mimeType: null, created: null, modified: null, ...extra })
function button(text: string) {
  const match = [...container.querySelectorAll('button')].find((node) => node.textContent === text || node.getAttribute('aria-label') === text)
  if (!match) throw new Error(`Missing button: ${text}`)
  return match
}

beforeEach(() => {
  vi.resetAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  mocks.load.mockResolvedValue({ numPages: 1 })
  mocks.read.mockResolvedValue({ attachments: [
    attachment('doc:0', 'factur-x.xml', { description: 'Invoice data', size: 2048 }),
    attachment('page:1:3', 'photo.jpg', { page: 1 }),
    attachment('doc:1', 'linked.docx', { readable: false, size: null }),
  ] })
  mocks.extract.mockImplementation(async (_file: File, ids: string[]) => new File(['x'], ids.length ? 'factur-x.xml' : 'Invoice_attachments.zip'))
  mocks.edit.mockResolvedValue(new File(['pdf'], 'Invoice_attachments.pdf', { type: 'application/pdf' }))
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

async function open() {
  await act(async () => root.render(<HandoffContext value={{ delivery: null, send: mocks.send }}><AttachmentsTool /></HandoffContext>))
  await act(async () => button('Choose fixture').click())
}

it('lists attachments with where they are, and saves one or all of them', async () => {
  await open()
  const text = container.querySelector('[aria-label="Attachments in this PDF"]')!.textContent
  expect(text).toContain('factur-x.xml')
  expect(text).toContain('2048 B · attached to the document')
  expect(text).toContain('Invoice data')
  expect(text).toContain('in a comment on page 1')
  expect(text).toContain('Points to a file outside the PDF')
  expect(container.querySelector('[aria-label="Download linked.docx"]')).toBeNull()
  await act(async () => button('Download factur-x.xml').click())
  expect(mocks.extract.mock.calls[0][1]).toEqual(['doc:0'])
  expect(mocks.save.mock.calls[0][0].name).toBe('factur-x.xml')
  await act(async () => button('Download all as ZIP').click())
  expect(mocks.extract.mock.calls[1][1]).toEqual([])
})

it('removes and adds files, then previews the changed PDF', async () => {
  await open()
  expect(button('Add or remove a file first').disabled).toBe(true)
  await act(async () => button('Remove photo.jpg').click())
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
  const added = new File(['plan'], 'plan.txt', { type: 'text/plain' })
  Object.defineProperty(input, 'files', { value: [added], configurable: true })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  await act(async () => {
    const description = container.querySelector<HTMLInputElement>('[aria-label="Description for plan.txt"]')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(description, 'Project plan')
    description.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => button('Preview PDF with these changes').click())
  const [, remove, files] = mocks.edit.mock.calls[0]
  expect(remove).toEqual(['page:1:3'])
  expect(files.map((item: { file: File; description: string }) => [item.file.name, item.description])).toEqual([['plan.txt', 'Project plan']])
  await act(async () => button('Render output page').click())
  expect(container.textContent).toContain('Invoice_attachments.pdf')
  await act(async () => button('Keep photo.jpg').click())
  expect(container.textContent).not.toContain('Invoice_attachments.pdf')
})

it('shows a PDF without attachments and download errors', async () => {
  mocks.read.mockResolvedValue({ attachments: [attachment('doc:0', 'a.txt')] })
  mocks.extract.mockRejectedValue(new Error('a.txt is stored in a way that can’t be read.'))
  await open()
  await act(async () => button('Download a.txt').click())
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('can’t be read')
  mocks.read.mockResolvedValue({ attachments: [] })
  await act(async () => button('Choose another file').click())
  await act(async () => button('Choose fixture').click())
  expect(container.textContent).toContain('This PDF has no attached files.')
})
