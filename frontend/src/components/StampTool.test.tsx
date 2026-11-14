// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HandoffContext } from '../lib/handoff'
import { StampTool } from './StampTool'

const mocks = vi.hoisted(() => ({ stamp: vi.fn(), load: vi.fn(), cancel: vi.fn(), send: vi.fn(), save: vi.fn() }))
vi.mock('../lib/api', async (original) => ({ ...await original<typeof import('../lib/api')>(), stampPdf: mocks.stamp, saveFile: mocks.save }))
vi.mock('../lib/pdf', () => ({ closePdf: vi.fn(), formatSize: () => '1 KB' }))
vi.mock('../lib/usePdfLoader', () => ({ usePdfLoader: () => ({ load: mocks.load, cancel: mocks.cancel }) }))
vi.mock('./PageThumbnail', () => ({ PageThumbnail: () => <canvas /> }))
vi.mock('./DocumentPreview', () => ({ DocumentPreview: ({ doc, onReady }: { doc: never; onReady: (doc: never) => void }) => <button onClick={() => onReady(doc)}>Render page</button> }))
vi.mock('./Dropzone', () => ({ Dropzone: ({ onFiles }: { onFiles: (files: File[]) => void }) => <button onClick={() => onFiles([new File(['pdf'], 'Report.pdf', { type: 'application/pdf' })])}>Choose fixture</button> }))

let root: Root, container: HTMLDivElement
const logo = new File(['png'], 'logo.png', { type: 'image/png' })
function button(text: string) {
  const match = [...container.querySelectorAll('button')].find((node) => node.textContent === text)
  if (!match) throw new Error(`Missing button: ${text}`)
  return match
}
const control = <T extends Element>(label: string) => container.querySelector<T>(`[aria-label="${label}"]`)!
async function chooseImage(file: File) {
  const input = control<HTMLInputElement>('Watermark image file')
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
}
async function set(label: string, value: string) {
  await act(async () => {
    const element = control<HTMLInputElement | HTMLSelectElement>(label)
    Object.getOwnPropertyDescriptor(element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  })
}

beforeEach(() => {
  vi.resetAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:logo'), revokeObjectURL: vi.fn() }))
  mocks.load.mockResolvedValue({ numPages: 2 })
  mocks.stamp.mockResolvedValue(new File(['out'], 'Report_stamped.pdf', { type: 'application/pdf' }))
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

async function open() {
  await act(async () => root.render(<HandoffContext value={{ delivery: null, send: mocks.send }}><StampTool /></HandoffContext>))
  await act(async () => button('Choose fixture').click())
}

it('adds an image watermark with its own settings and sends the picture', async () => {
  await open()
  await act(async () => control<HTMLInputElement>('Page numbers').click())
  await act(async () => control<HTMLInputElement>('Image watermark').click())
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Choose an image for the image watermark.')
  expect(button('Preview changes').disabled).toBe(true)
  await chooseImage(logo)
  expect(container.textContent).toContain('logo.png')
  expect(container.querySelector('img[alt="Watermark image"]')?.getAttribute('src')).toBe('blob:logo')
  await set('Image position', 'bottom-right')
  await set('Image width (% of page)', '25')
  await set('Image opacity', '60')
  await act(async () => button('Preview changes').click())
  const [, settings, , image] = mocks.stamp.mock.calls[0]
  expect(settings).toEqual({ pages: '1-2', numbers: null, watermark: null, image: { position: 'bottom-right', width: 25, margin: 24, opacity: 0.6, rotation: 0 } })
  expect(image).toBe(logo)
  await act(async () => button('Render page').click())
  expect(container.textContent).toContain('2 pages marked · Image watermark')
  // Another picture makes the preview out of date.
  await chooseImage(new File(['other'], 'seal.png', { type: 'image/png' }))
  expect(container.textContent).not.toContain('2 pages marked')
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:logo')
})

it('combines all three marks, rejects bad values, and takes a dropped picture', async () => {
  await open()
  await act(async () => control<HTMLInputElement>('Text watermark').click())
  await act(async () => control<HTMLInputElement>('Image watermark').click())
  await act(async () => {
    window.dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: { files: [logo], types: ['Files'] } }))
  })
  expect(container.textContent).toContain('logo.png')
  await set('Image width (% of page)', '120')
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Image width must be from 1% to 100% of the page width.')
  await set('Image width (% of page)', '40')
  await act(async () => button('Preview changes').click())
  const [, settings, , image] = mocks.stamp.mock.calls[0]
  expect(settings.numbers).not.toBeNull()
  expect(settings.watermark).not.toBeNull()
  expect(settings.image).toEqual({ position: 'center', width: 40, margin: 24, opacity: 0.3, rotation: 0 })
  expect(image).toBe(logo)
  await act(async () => button('Render page').click())
  expect(container.textContent).toContain('Page numbers, text watermark and image watermark')
})
