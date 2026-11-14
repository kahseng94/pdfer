// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HandoffContext } from '../lib/handoff'
import { ImposeTool } from './ImposeTool'

const mocks = vi.hoisted(() => ({ impose: vi.fn(), load: vi.fn(), cancel: vi.fn(), send: vi.fn() }))
vi.mock('../lib/api', async (original) => ({ ...await original<typeof import('../lib/api')>(), imposePdf: mocks.impose }))
vi.mock('../lib/pdf', () => ({ closePdf: vi.fn(), formatSize: () => '1 KB' }))
vi.mock('../lib/usePdfLoader', () => ({ usePdfLoader: () => ({ load: mocks.load, cancel: mocks.cancel }) }))
vi.mock('./PageThumbnail', () => ({ PageThumbnail: () => <canvas /> }))
vi.mock('./DocumentPreview', () => ({ DocumentPreview: ({ doc, onReady }: { doc: never; onReady: (doc: never) => void }) => <button onClick={() => onReady(doc)}>Render output page</button> }))
vi.mock('./Dropzone', () => ({ Dropzone: ({ onFiles }: { onFiles: (files: File[]) => void }) => <button onClick={() => onFiles([new File(['pdf'], 'Zine.pdf', { type: 'application/pdf' })])}>Choose fixture</button> }))

let root: Root, container: HTMLDivElement
function button(text: string) {
  const found = [...container.querySelectorAll('button')].find((node) => node.textContent === text)
  if (!found) throw new Error(`Missing button: ${text}`)
  return found
}
async function choose(name: string, index: number) {
  await act(async () => container.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)[index].click())
}
async function type(selector: string, value: string) {
  await act(async () => {
    const input = container.querySelector<HTMLInputElement>(selector)!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const status = () => container.querySelector('[role="status"]')?.textContent ?? ''

beforeEach(() => {
  vi.resetAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  mocks.load.mockImplementation(async (file: File) => ({ numPages: file.name === 'Zine.pdf' ? 6 : 3 }))
  mocks.impose.mockResolvedValue(new File(['out'], 'Zine_4up.pdf', { type: 'application/pdf' }))
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

async function open() {
  await act(async () => root.render(<HandoffContext value={{ delivery: null, send: mocks.send }}><ImposeTool /></HandoffContext>))
  await act(async () => button('Choose fixture').click())
}

it('lays out pages per sheet and previews the real output before download', async () => {
  await open()
  expect(status()).toContain('6 pages on 3 sheets, 2 per sheet.')
  expect(status()).not.toContain('more than once')
  await choose('impose-per-sheet', 1)
  expect(status()).toContain('6 pages on 2 sheets, 4 per sheet.')
  await act(async () => button('Preview sheets').click())
  expect(mocks.impose).toHaveBeenCalledOnce()
  expect(mocks.impose.mock.calls[0][1]).toMatchObject({ mode: 'nup', perSheet: 4, paper: 'source', margin: 5, gap: 5, pages: '' })
  expect(container.textContent).not.toContain('Download PDF')
  await act(async () => button('Render output page').click())
  expect(container.textContent).toContain('Download PDF')
  // A changed setting removes the outdated preview.
  await choose('impose-per-sheet', 0)
  expect(container.textContent).not.toContain('Download PDF')
})

it('explains how a booklet prints, including blank pages', async () => {
  await open()
  await choose('impose-mode', 1)
  await type('#impose-pages', '1-5')
  expect(status()).toContain('5 pages and 3 blank pages at the end make 2 sheets of paper, printed on both sides (4 sides in the PDF).')
  expect(status()).toContain('The first sheet holds a blank page and page 1 on the front, and page 2 and a blank page on the back.')
  expect(status()).toContain('flipping on the short edge')
  await act(async () => {
    const select = [...container.querySelectorAll('select')].find((node) => node.querySelector('option[value="long"]'))!
    select.value = 'long'; select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(status()).toContain('flipping on the long edge')
  await type('#impose-pages', '1-5, 5')
  expect(status()).toContain('Pages entered more than once are printed each time.')
  await type('#impose-pages', '1-5')
  await act(async () => button('Preview booklet').click())
  expect(mocks.impose.mock.calls[0][1]).toMatchObject({ mode: 'booklet', longEdge: true, pages: '1-5' })
})

it('blocks invalid pages and spacing, and shows backend errors', async () => {
  await open()
  await type('#impose-pages', '7')
  expect(container.textContent).toContain('Not valid for this 6-page file: 7')
  expect(button('Preview sheets').disabled).toBe(true)
  await type('#impose-pages', '')
  const margin = [...container.querySelectorAll('label')].find((node) => node.textContent?.startsWith('Margin'))!.querySelector('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(margin, '80')
    margin.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Margin must be between 0 and 50 mm.')
  expect(button('Preview sheets').disabled).toBe(true)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(margin, '40')
    margin.dispatchEvent(new Event('input', { bubbles: true }))
  })
  mocks.impose.mockRejectedValue(new Error('The margin and gap leave too little room for the pages.'))
  await act(async () => button('Preview sheets').click())
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('too little room')
})
