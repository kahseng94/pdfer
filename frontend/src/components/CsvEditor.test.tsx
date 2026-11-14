// @vitest-environment happy-dom
import { File as NodeFile } from 'node:buffer'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HandoffContext } from '../lib/handoff'
import { parseCsv } from '../lib/csvEditor'
import { CsvEditor } from './CsvEditor'
const mocks = vi.hoisted(() => ({ save: vi.fn(), send: vi.fn(), dirty: vi.fn(), close: vi.fn() }))
vi.mock('../lib/api', async (original) => ({ ...await original<typeof import('../lib/api')>(), saveFile: mocks.save }))
let root: Root, container: HTMLDivElement
function cell(row: number, column: number) { return container.querySelector<HTMLElement>(`[role=row][aria-rowindex="${row + 2}"] [role=gridcell][aria-colindex="${column + 2}"]`)! }
const grid = () => container.querySelector<HTMLElement>('[role=grid]')!
const field = () => container.querySelector<HTMLTextAreaElement>('textarea')!
async function click(label: string) {
  const button = [...container.querySelectorAll('button')].find((button) => button.textContent === label)
  expect(button, label).toBeDefined()
  await act(async () => button!.click())
}
async function key(key: string, target: HTMLElement = grid(), modifiers = {}) { await act(async () => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...modifiers }))) }
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function select(row: number, column: number) { await act(async () => cell(row, column).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))) }
async function paste(text: string) {
  await act(async () => {
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } })
    grid().dispatchEvent(event)
  })
}
beforeEach(async () => {
  vi.resetAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('File', NodeFile)
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
  await act(async () => root.render(<HandoffContext value={{ delivery: null, send: mocks.send }}><CsvEditor file={new File(['name,code\nA,007\n'], 'list.csv')} source={{ document: parseCsv('name,code\nA,007\n', ','), separator: ',' }} onDirty={mocks.dirty} onClose={mocks.close} /></HandoffContext>))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

it('edits cells with Enter/Tab, cancels with Escape and supports undo/redo shortcuts', async () => {
  expect(grid().getAttribute('aria-readonly')).toBe('false')
  await select(1, 0); await key('F2'); await type('Café, "tea"'); await key('Tab', field())
  expect(cell(1, 0).textContent).toBe('Café, "tea"')
  expect(cell(1, 1).getAttribute('aria-selected')).toBe('true')
  expect(mocks.dirty).toHaveBeenLastCalledWith(true)
  await key('z', grid(), { ctrlKey: true }); expect(cell(1, 0).textContent).toBe('A')
  expect(mocks.dirty).toHaveBeenLastCalledWith(false)
  await key('z', grid(), { ctrlKey: true, shiftKey: true }); expect(cell(1, 0).textContent).toBe('Café, "tea"')
  await key('Enter'); await type('discard'); await key('Escape', field())
  expect(cell(1, 1).textContent).toBe('007')
  await key('x'); expect(field().value).toBe('x'); await key('Enter', field())
  expect(cell(1, 1).textContent).toBe('x')
})

it('commits a pending cell before export and sends edited bytes to CSV to Excel', async () => {
  await select(1, 0); await key('Enter'); await type('line 1\nline 2')
  await click('Download CSV')
  expect(parseCsv(await mocks.save.mock.calls[0][0].text(), ',').rows).toEqual([['name', 'code'], ['line 1\nline 2', '007']])
  expect(mocks.dirty).toHaveBeenLastCalledWith(false)
  await select(1, 1); await key('Enter'); await type('008'); await click('Open in CSV to Excel')
  expect(mocks.send.mock.calls[0][0]).toBe('csv-excel')
  expect(parseCsv(await mocks.send.mock.calls[0][1].text(), ',').rows[1]).toEqual(['line 1\nline 2', '008'])
  expect(mocks.dirty).toHaveBeenLastCalledWith(true)
})

it('pastes a range as one undo step and restores dimensions on undo', async () => {
  await select(1, 1); await paste('001\t"multi\nline"\r\n002\tlast\r\n')
  expect(grid().getAttribute('aria-rowcount')).toBe('4')
  expect(grid().getAttribute('aria-colcount')).toBe('4')
  expect(cell(1, 1).textContent).toBe('001'); expect(cell(1, 2).textContent).toBe('multi\nline')
  expect(cell(2, 2).textContent).toBe('last')
  await click('Undo'); expect(grid().getAttribute('aria-rowcount')).toBe('3'); expect(cell(1, 1).textContent).toBe('007')
  await click('Redo'); expect(cell(2, 2).textContent).toBe('last')
})

it('inserts and deletes rows and columns and exports their new order', async () => {
  await select(1, 0); await click('Insert row above'); await click('Insert column right')
  expect(cell(2, 0).textContent).toBe('A'); expect(cell(2, 2).textContent).toBe('007')
  await click('Delete column'); await click('Delete row')
  expect(cell(1, 1).textContent).toBe('007')
  await click('Undo'); expect(cell(2, 1).textContent).toBe('007')
  await click('Download CSV')
  expect(parseCsv(await mocks.save.mock.calls[0][0].text(), ',').rows).toEqual([['name', 'code'], ['', ''], ['A', '007']])
})

it('warns before unload for uncommitted input and leaves bad pastes unchanged', async () => {
  await key('Enter'); await type('pending')
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event); expect(event.defaultPrevented).toBe(true)
  await key('Escape', field()); await paste('"unfinished')
  expect(container.querySelector('[role=alert]')!.textContent).toContain('closing quote')
  expect(cell(0, 0).textContent).toBe('name')
  expect(mocks.dirty).toHaveBeenLastCalledWith(false)
})

async function control(label: string, value: string) {
  const element = container.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`)!
  expect(element, label).not.toBeNull()
  await act(async () => {
    const prototype = element.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}
async function checkbox(label: string) {
  const element = [...container.querySelectorAll('label')].find((node) => node.textContent === label)!.querySelector<HTMLInputElement>('input')!
  await act(async () => element.click())
}
async function data(raw: string) {
  await act(async () => root.render(<HandoffContext value={{ delivery: null, send: mocks.send }}><CsvEditor key={raw} file={new File([raw], 'list.csv')} source={{ document: parseCsv(raw, ','), separator: ',' }} onDirty={mocks.dirty} onClose={mocks.close} /></HandoffContext>))
  await act(async () => { container.querySelector('details')!.open = true })
}
async function filter(value: string, column = '0') {
  await click('Add filter'); await control('Filter column 1', column); await control('Filter value 1', value); await click('Apply filters')
}

it('sorts several columns with header protection and restores the original order with undo', async () => {
  await data('Group,Amount\nb,3\na,2\na,10\n')
  await click('Add sort column'); await control('Sort type 2', 'number'); await control('Sort order 2', 'desc')
  await click('Apply sort')
  expect(cell(0, 0).textContent).toBe('Group'); expect(cell(1, 1).textContent).toBe('10'); expect(cell(3, 0).textContent).toBe('b')
  await click('Undo'); expect(cell(1, 0).textContent).toBe('b')
  expect(mocks.dirty).toHaveBeenLastCalledWith(false)
  await click('Redo'); await click('Download CSV')
  expect(await mocks.save.mock.calls[0][0].text()).toBe('Group,Amount\r\na,10\r\na,2\r\nb,3\r\n')
})

it('maps edits and pastes to visible source rows and exports either the full data or filtered subset', async () => {
  await data('Kind,Code\nkeep,001\nhidden,002\nkeep,003\n')
  await filter('keep')
  expect([...container.querySelectorAll('[role=rowheader]')].map((node) => node.textContent)).toEqual(['1', '2', '4'])
  expect(mocks.dirty).toHaveBeenLastCalledWith(false)
  await select(2, 1); await key('Enter'); expect(field().getAttribute('aria-label')).toBe('Edit B4')
  await type('004'); await key('Enter', field())
  await select(1, 1); await paste('005\n006')
  expect(cell(1, 1).textContent).toBe('005'); expect(cell(2, 1).textContent).toBe('006')
  await click('Download filtered CSV')
  expect(mocks.save.mock.calls[0][0].name).toBe('list_filtered.csv')
  expect(await mocks.save.mock.calls[0][0].text()).toBe('Kind,Code\r\nkeep,005\r\nkeep,006\r\n')
  expect(mocks.dirty).toHaveBeenLastCalledWith(true)
  await click('Open in CSV to Excel')
  expect(await mocks.send.mock.calls[0][1].text()).toBe('Kind,Code\r\nkeep,005\r\nhidden,002\r\nkeep,006\r\n')
  await click('Download CSV')
  expect(await mocks.save.mock.calls[1][0].text()).toBe('Kind,Code\r\nkeep,005\r\nhidden,002\r\nkeep,006\r\n')
  expect(mocks.dirty).toHaveBeenLastCalledWith(false)
  await click('Undo'); expect(cell(2, 1).textContent).toBe('004')
  await click('Clear filters'); expect(cell(2, 1).textContent).toBe('002')
})

it('cleans visible rows, removes duplicates by selected column and undoes each bulk change', async () => {
  await data('Key,Value\nkeep,  a  \nhidden,  untouched  \nkeep, a \nkeep,b\n')
  await filter('keep')
  await click('Trim whitespace')
  expect(cell(1, 1).textContent).toBe('a'); expect(cell(2, 1).textContent).toBe('a')
  await click('Remove duplicates')
  expect(container.textContent).toContain('Removed 1 duplicate rows')
  expect(grid().getAttribute('aria-rowcount')).toBe('4')
  await click('Undo'); expect(grid().getAttribute('aria-rowcount')).toBe('5')
  await select(1, 0); await control('Columns to change', 'selected'); await click('Remove duplicates')
  expect(container.textContent).toContain('Removed 2 duplicate rows')
  await click('Download CSV')
  expect(await mocks.save.mock.calls[0][0].text()).toBe('Key,Value\r\nkeep,a\r\nhidden,  untouched  \r\n')
  await click('Undo'); await click('Undo')
  expect(mocks.dirty).toHaveBeenLastCalledWith(true) // Downloaded the deduplicated version.
  expect(cell(1, 1).textContent).toBe('  a  ')
})

it('finds and replaces literal values using case, whole-cell and visible/all row controls', async () => {
  await data('Kind,Value\nkeep,Cat cat\nhidden,CAT\nkeep,cat\n')
  await filter('keep'); await control('Find in CSV', 'cat'); await control('Replace with', '$&')
  await click('Replace all')
  expect(cell(1, 1).textContent).toBe('$& $&'); expect(cell(2, 1).textContent).toBe('$&')
  await click('Undo'); await checkbox('Match entire cell'); await checkbox('Match case'); await click('Replace all')
  expect(cell(1, 1).textContent).toBe('Cat cat'); expect(cell(2, 1).textContent).toBe('$&')
  await control('Rows to change', 'all'); await checkbox('Match case'); await click('Replace all'); await click('Clear filters')
  expect(cell(2, 1).textContent).toBe('$&')
  await click('Undo'); expect(cell(2, 1).textContent).toBe('CAT')
})

it('handles no matches without editing hidden data and retains valid filters after a bad condition', async () => {
  await data('Key,Value\nkeep,10\nother,20\n')
  await filter('keep'); await control('Filter condition 1', 'greater'); await control('Filter value 1', 'not a number'); await click('Apply filters')
  expect(container.querySelector('[role=alert]')!.textContent).toContain('Enter a number')
  expect(grid().getAttribute('aria-rowcount')).toBe('3')
  await control('Filter condition 1', 'equals'); await control('Filter value 1', 'missing'); await click('Apply filters')
  await checkbox('First row contains column names')
  expect(grid().getAttribute('aria-rowcount')).toBe('1')
  expect([...container.querySelectorAll('button')].find((node) => node.textContent?.startsWith('Edit cell'))!.disabled).toBe(true)
  expect([...container.querySelectorAll('button')].find((node) => node.textContent === 'Download filtered CSV')!.disabled).toBe(true)
  await click('Clear filters'); expect(grid().getAttribute('aria-rowcount')).toBe('4')
  expect(mocks.dirty).toHaveBeenLastCalledWith(false)
})

it('clears column-dependent rules after column operations so undo cannot target the wrong column', async () => {
  await data('Key,Value\nkeep,yes\nother,no\n')
  await filter('yes', '1'); await click('Insert column left')
  expect(container.textContent).not.toContain('active filters')
  expect(grid().getAttribute('aria-rowcount')).toBe('4')
  await click('Undo'); expect(cell(1, 1).textContent).toBe('yes')
  expect(container.querySelector('[aria-label="Filter column 1"]')).toBeNull()
})
