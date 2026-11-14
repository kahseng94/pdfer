// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HandoffContext } from '../lib/handoff'
import { noTextSentence, type TableScan } from '../lib/pdfTables'
import { TablesTool } from './TablesTool'

const mocks = vi.hoisted(() => ({ find: vi.fn(), excel: vi.fn(), load: vi.fn(), cancel: vi.fn(), send: vi.fn(), save: vi.fn() }))
vi.mock('../lib/api', async (original) => ({ ...await original<typeof import('../lib/api')>(), findTables: mocks.find, csvToExcel: mocks.excel, saveFile: mocks.save }))
vi.mock('../lib/pdf', () => ({ closePdf: vi.fn(), formatSize: () => '1 KB' }))
vi.mock('../lib/usePdfLoader', () => ({ usePdfLoader: () => ({ load: mocks.load, cancel: mocks.cancel }) }))
vi.mock('./PageThumbnail', () => ({ PageThumbnail: () => <canvas /> }))
vi.mock('./Dropzone', () => ({ Dropzone: ({ onFiles }: { onFiles: (files: File[]) => void }) => <button onClick={() => onFiles([new File(['pdf'], 'Statement.pdf', { type: 'application/pdf' })])}>Choose fixture</button> }))

let root: Root, container: HTMLDivElement
const scan = (): TableScan => ({
  pages: 5, searched: [1, 2, 3, 4, 5], noText: [4, 5],
  tables: [
    { page: 1, index: 1, bbox: [72, 92, 432, 164], pageSize: [612, 792], rows: [['Date', 'Amount'], ['1 May', '10']] },
    { page: 2, index: 1, bbox: [72, 92, 432, 164], pageSize: [612, 792], rows: [['Date', 'Amount'], ['2 May', '7'], ...Array.from({ length: 8 }, (_, i) => [`${i + 3} May`, '1'])] },
  ],
})
function button(text: string) {
  const found = [...container.querySelectorAll('button')].find((node) => node.textContent === text)
  if (!found) throw new Error(`Missing button: ${text}; have ${[...container.querySelectorAll('button')].map((node) => node.textContent).join(' | ')}`)
  return found
}
function checkbox(label: string) {
  return container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`) ?? [...container.querySelectorAll('label')].find((node) => node.textContent?.startsWith(label))!.querySelector('input')!
}
async function type(selector: string, value: string) {
  await act(async () => {
    const input = container.querySelector<HTMLInputElement>(selector)!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function open() {
  await act(async () => root.render(<HandoffContext value={{ delivery: null, send: mocks.send }}><TablesTool /></HandoffContext>))
  await act(async () => button('Choose fixture').click())
}

beforeEach(() => {
  vi.resetAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  mocks.load.mockResolvedValue({ numPages: 5 })
  mocks.find.mockImplementation(async () => scan())
  mocks.excel.mockResolvedValue({ file: new File(['xlsx'], 'combined.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), summary: null })
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

it('looks for ruled tables on every page by default and previews each one', async () => {
  await open()
  await act(async () => button('Find tables').click())
  expect(mocks.find).toHaveBeenCalledOnce()
  expect(mocks.find.mock.calls[0].slice(0, 3)).toEqual([expect.objectContaining({ name: 'Statement.pdf' }), '', 'lines'])
  expect(container.textContent).toContain('Found 2 tables on 5 pages. 2 selected.')
  expect(container.textContent).toContain('Page 2 table 1')
  expect(container.textContent).toContain('10 rows × 2 columns')
  expect(container.textContent).toContain('and 4 more rows')
  expect(container.querySelectorAll('[aria-label="Page 2 table 1 preview"] tr')).toHaveLength(6)
  expect(container.textContent).toContain('Pages 4-5 have no text')
  await act(async () => button('Open in OCR').click())
  expect(mocks.send).toHaveBeenCalledWith('ocr', expect.objectContaining({ name: 'Statement.pdf' }))
})

it('words the scanned-page notice for one page, several, or all of them', () => {
  expect(noTextSentence({ searched: [1, 2, 3, 4], noText: [4] })).toBe('Page 4 has no text, so it looks scanned.')
  expect(noTextSentence({ searched: [1, 2, 3, 5], noText: [2, 3, 5] })).toBe('Pages 2-3, 5 have no text, so they look scanned.')
  expect(noTextSentence({ searched: [7], noText: [7] })).toBe('This page has no text, so it looks scanned.')
  expect(noTextSentence({ searched: [1, 2], noText: [1, 2] })).toBe('These pages have no text, so they look scanned.')
})

it('saves the selected tables as a workbook with one sheet per table', async () => {
  await open()
  await type('#table-pages', '1-3')
  await act(async () => (container.querySelectorAll<HTMLInputElement>('input[name="table-mode"]')[1]).click())
  await act(async () => button('Find tables').click())
  expect(mocks.find.mock.calls[0].slice(1, 3)).toEqual(['1-3', 'text'])
  await act(async () => checkbox('Include Page 1 table 1').click())
  await act(async () => button('Save 1 table as Excel').click())
  const [sources, options] = mocks.excel.mock.calls[0]
  expect(sources.map((file: File) => file.name)).toEqual(['Page 2 table 1.csv'])
  expect(options).toEqual({ delimiter: 'comma', detectTypes: true, header: true })
  expect(container.textContent).toContain('Statement_tables.xlsx')
  await act(async () => button('Download').click())
  expect(mocks.save.mock.calls[0][0].name).toBe('Statement_tables.xlsx')
  // The result goes away once the selection it was made from changes.
  await act(async () => checkbox('Include Page 1 table 1').click())
  expect(container.textContent).not.toContain('Statement_tables.xlsx')
})

it('combines tables into one CSV without asking the backend', async () => {
  await open()
  await act(async () => button('Find tables').click())
  await act(async () => (container.querySelectorAll<HTMLInputElement>('input[name="table-format"]')[1]).click())
  await act(async () => checkbox('Combine the selected tables into one').click())
  await act(async () => button('Save 2 tables as CSV').click())
  expect(mocks.excel).not.toHaveBeenCalled()
  expect(container.textContent).toContain('Statement_tables.csv')
  expect(container.textContent).toContain('2 tables combined into one')
})

it('says what to try when nothing is found, and forgets the search when the pages change', async () => {
  mocks.find.mockResolvedValue({ pages: 5, searched: [1], tables: [], noText: [] })
  await open()
  await type('#table-pages', '1')
  await act(async () => button('Find tables').click())
  expect(container.textContent).toContain('No tables found on 1 page.')
  expect(container.textContent).toContain('choose Tables without lines and look again')
  await type('#table-pages', '2')
  expect(container.textContent).not.toContain('No tables found')
  button('Find tables')
})

it('checks the page range before asking and shows backend errors', async () => {
  await open()
  await type('#table-pages', '9')
  expect(container.textContent).toContain('Not valid for this 5-page file: 9')
  expect(button('Find tables').disabled).toBe(true)
  await type('#table-pages', '2')
  mocks.find.mockRejectedValue(new Error('The text in Statement.pdf could not be read to find tables.'))
  await act(async () => button('Find tables').click())
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not be read')
})
