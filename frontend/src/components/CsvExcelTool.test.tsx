// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CsvConversionPreview } from '../lib/spreadsheets'
import type { WorkbookOptions } from '../lib/api'
import { HandoffContext } from '../lib/handoff'
import { CsvExcelTool } from './CsvExcelTool'

const mocks = vi.hoisted(() => ({ convert: vi.fn(), preview: vi.fn(), save: vi.fn(), send: vi.fn() }))
vi.mock('../lib/api', async (original) => ({ ...await original<typeof import('../lib/api')>(), csvToExcel: mocks.convert, previewCsvToExcel: mocks.preview, saveFile: mocks.save }))

let root: Root, container: HTMLDivElement
const workbook = new File(['xlsx'], 'combined.xlsx')
function button(label: string) {
  const node = [...container.querySelectorAll('button')].find((element) => element.textContent === label || element.getAttribute('aria-label') === label)
  if (!node) throw new Error(`Missing button ${label}`)
  return node
}
async function choose(...files: File[]) {
  await act(async () => {
    const input = container.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(input, 'files', { configurable: true, value: files })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
beforeEach(async () => {
  vi.resetAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  mocks.preview.mockImplementation(async (files: File[], _options: WorkbookOptions, starts: number[]) => ({ valid: true, removed: 0, files: files.map((file, index) => ({ source: file.name, rows: 2, columns: 2, startColumn: starts[index], labels: ['Code', 'Flag'], delimiter: 'comma', encoding: 'UTF-8', invalid: 0, errors: [], samples: [{ row: 2, cells: [{ raw: '007', value: '007', type: 'text', error: null, shortened: false }, { raw: 'TRUE', value: 'TRUE', type: 'boolean', error: null, shortened: false }] }] })) }))
  mocks.convert.mockResolvedValue({ file: workbook, summary: { sheets: [
    { name: 'sales', source: 'sales.csv', rows: 1204, columns: 8, delimiter: 'semicolon', encoding: 'Windows-1252' },
    { name: 'History_', source: 'History.csv', rows: 2, columns: 1, delimiter: 'comma', encoding: 'UTF-8' },
  ], removed: 2 } })
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
  await act(async () => root.render(<HandoffContext value={{ delivery: null, send: mocks.send }}><CsvExcelTool /></HandoffContext>))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

it('points workbooks to Excel to CSV', async () => {
  await choose(new File(['x'], 'book.xlsx'))
  expect(container.textContent).toContain('Excel workbooks were not added. Use Excel to CSV')
  expect(container.querySelector('li')).toBeNull()
})

it('converts the files in the chosen order and describes each sheet made', async () => {
  const history = new File(['1'], 'History.csv'), sales = new File(['2'], 'sales.csv')
  await choose(history, sales)
  expect(container.textContent).toContain('2 files become 2 sheets, in this order')
  await act(async () => button('Move sales.csv up').click())
  await act(async () => container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[0].click())
  expect(button('Convert 2 files to Excel').disabled).toBe(true)
  await act(async () => button('Preview columns').click())
  await act(async () => button('Convert 2 files to Excel').click())
  expect(mocks.convert.mock.calls[0][0]).toEqual([sales, history])
  expect(mocks.convert.mock.calls[0][1]).toEqual({ delimiter: 'auto', detectTypes: false, header: true, columnTypes: [{}, {}] })

  const sheets = [...container.querySelectorAll('[aria-label="Sheets made"] li')].map((item) => item.textContent)
  expect(sheets).toEqual([
    'sales · 1,204 rows × 8 columns · read as semicolon-separated Windows-1252 text',
    'History_ · 2 rows × 1 column · read as comma-separated UTF-8 text from History.csv',
  ])
  expect(container.textContent).toContain('Removed 2 control characters')
  await act(async () => button('Open in Excel to PDF').click())
  expect(mocks.send).toHaveBeenCalledWith('excel', workbook)

  await act(async () => button('Remove History.csv').click())
  expect(container.querySelector('[aria-label="Sheets made"]')).toBeNull()
  expect(button('Convert 1 file to Excel')).toBeTruthy()
})

it('blocks empty files before converting', async () => {
  await choose(new File([], 'empty.csv'))
  expect(container.querySelector('[role=alert]')!.textContent).toContain('empty.csv is empty')
  expect(button('Convert 1 file to Excel').disabled).toBe(true)
})


async function selectType(label: string, value: string) {
  await act(async () => {
    const select = container.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!
    select.value = value; select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
async function preview() { await act(async () => button('Preview columns').click()) }
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

it('requires a current valid preview and sends per-column overrides to conversion', async () => {
  await choose(new File(['data'], 'typed.csv'))
  expect(button('Convert 1 file to Excel').disabled).toBe(true)
  await preview()
  expect(container.querySelector('[aria-label="typed.csv conversion preview"]')!.textContent).toContain('text → 007')
  await selectType('typed.csv column A type', 'text')
  await selectType('typed.csv column B type', 'number')
  expect(button('Convert 1 file to Excel').disabled).toBe(true)
  expect(container.querySelector('[aria-label="typed.csv conversion preview"] tbody')).toBeNull()
  await preview()
  expect(mocks.preview.mock.calls[1][1].columnTypes).toEqual([{ '0': 'text', '1': 'number' }])
  await act(async () => button('Convert 1 file to Excel').click())
  expect(mocks.convert.mock.calls[0][1].columnTypes).toEqual([{ '0': 'text', '1': 'number' }])
  await selectType('typed.csv column B type', 'auto')
  expect(container.querySelector('[aria-label="Sheets made"]')).toBeNull()
  await preview()
  expect(mocks.preview.mock.calls[2][1].columnTypes).toEqual([{ '0': 'text' }])
})

it('keeps type mappings with their file when reordered or removed, including duplicate names', async () => {
  const first = new File(['first'], 'same.csv'), second = new File(['second'], 'same.csv')
  await choose(first, second); await preview()
  const selects = container.querySelectorAll<HTMLSelectElement>('[aria-label="same.csv column A type"]')
  await act(async () => { selects[0].value = 'text'; selects[0].dispatchEvent(new Event('change', { bubbles: true })) })
  await act(async () => { selects[1].value = 'number'; selects[1].dispatchEvent(new Event('change', { bubbles: true })) })
  await act(async () => container.querySelectorAll<HTMLButtonElement>('[aria-label="Move same.csv up"]')[1].click())
  await preview()
  expect(mocks.preview.mock.calls[1][0]).toEqual([second, first])
  expect(mocks.preview.mock.calls[1][1].columnTypes).toEqual([{ '0': 'number' }, { '0': 'text' }])
  await act(async () => container.querySelectorAll<HTMLButtonElement>('[aria-label="Remove same.csv"]')[0].click())
  await preview()
  expect(mocks.preview.mock.calls[2][0]).toEqual([first])
  expect(mocks.preview.mock.calls[2][1].columnTypes).toEqual([{ '0': 'text' }])
})

it('blocks invalid values found beyond the sample and clears types when the separator changes', async () => {
  await choose(new File(['data'], 'typed.csv')); await preview()
  const valid = await mocks.preview.mock.results[0].value as CsvConversionPreview
  await selectType('typed.csv column A type', 'number')
  mocks.preview.mockResolvedValueOnce({ ...valid, valid: false, files: [{ ...valid.files[0], invalid: 1, rows: 100, errors: [{ row: 99, column: 0, message: 'Choose Text to preserve it.' }] }] })
  await preview()
  expect(container.textContent).toContain('Row 99, column A: Choose Text to preserve it.')
  expect(button('Convert 1 file to Excel').disabled).toBe(true)
  await act(async () => {
    const select = container.querySelector<HTMLSelectElement>('select')!
    select.value = 'semicolon'; select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(container.querySelector('[aria-label="typed.csv conversion preview"]')).toBeNull()
  await preview()
  expect(mocks.preview.mock.calls[2][1].columnTypes).toEqual([{}])
  expect(mocks.preview.mock.calls[2][1].delimiter).toBe('semicolon')
})

it('cancels preview or conversion when settings change and ignores late results', async () => {
  await choose(new File(['data'], 'typed.csv')); await preview()
  const data = await mocks.preview.mock.results[0].value as CsvConversionPreview
  const pending = deferred<CsvConversionPreview>(); mocks.preview.mockReturnValueOnce(pending.promise)
  await act(async () => button('Preview columns').click())
  const signal = mocks.preview.mock.calls[1][3] as AbortSignal
  await act(async () => container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1].click())
  expect(signal.aborted).toBe(true)
  await act(async () => pending.resolve(data))
  expect(button('Convert 1 file to Excel').disabled).toBe(true)
  await preview()
  const conversion = deferred<{ file: File; summary: null }>(); mocks.convert.mockReturnValueOnce(conversion.promise)
  await act(async () => button('Convert 1 file to Excel').click())
  await selectType('typed.csv column A type', 'text')
  expect((mocks.convert.mock.calls[0][2] as AbortSignal).aborted).toBe(true)
  await act(async () => conversion.resolve({ file: workbook, summary: null }))
  expect(container.textContent).not.toContain('Download')
})

it('pages through wide files and retains choices outside the current twenty columns', async () => {
  await choose(new File(['data'], 'wide.csv')); await preview()
  const data = await mocks.preview.mock.results[0].value as CsvConversionPreview
  mocks.preview.mockImplementation(async (_files: File[], _options: WorkbookOptions, starts: number[]) => ({ ...data, files: [{ ...data.files[0], columns: 25, startColumn: starts[0], labels: [], samples: [] }] }))
  await preview()
  await selectType('wide.csv column A type', 'text')
  await act(async () => button('Next columns for wide.csv').click())
  expect(mocks.preview.mock.calls[2][2]).toEqual([20])
  await selectType('wide.csv column U type', 'number')
  await preview()
  expect(mocks.preview.mock.calls[3][1].columnTypes).toEqual([{ '0': 'text', '20': 'number' }])
  expect(button('Convert 1 file to Excel').disabled).toBe(false)
})
