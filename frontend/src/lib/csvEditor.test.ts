import { describe, expect, it } from 'vitest'
import { changeCsvStructure, commitCsv, csvEditedFile, encodeCsv, parseCsv, pasteCells, readCsvSource, redoCsv, setCsvCell, undoCsv, type CsvHistory } from './csvEditor'
import type { SheetView } from './sheetView'
const view = (patch: Partial<SheetView> = {}): SheetView => ({ sheets: [{ name: 'data', hidden: false }], sheet: 0, rows: [['trimmed display']], columns: 1, truncated: false, formulas: [], values: [], csv: { delimiter: 'comma', encoding: 'UTF-8' }, ...patch })

it('round trips exact values, ragged rows, blank records and trailing empty fields', () => {
  const raw = 'name,code,notes,\r\n"Café, tea",007,"Line 1\r\nLine ""2""",\r\n\r\n""\r\n,,\r\n'
  const doc = parseCsv(raw, ',')
  expect(doc.rows).toEqual([['name', 'code', 'notes', ''], ['Café, tea', '007', 'Line 1\r\nLine "2"', ''], [], [''], ['', '', '']])
  expect(doc.columns).toBe(4)
  expect(parseCsv(encodeCsv(doc, ','), ',')).toEqual(doc)
  expect(parseCsv('""', ',').rows).toEqual([['']])
  expect(parseCsv('a,b,', ',').rows).toEqual([['a', 'b', '']])
  expect(parseCsv('', ',').rows).toEqual([])
})

it('loads original bytes instead of the trimmed display and honors separator hints', async () => {
  const source = await readCsvSource(new File(['\uFEFFsep=|\r\n001|=A1|\r\n\r\n'], 'data.csv'), view({ csv: { delimiter: 'pipe', encoding: 'UTF-8' } }))
  expect(source.separator).toBe('|')
  expect(source.document.rows).toEqual([['001', '=A1', ''], []])
  const output = csvEditedFile(source.document, new File([], 'data.csv'), source.separator, true)
  const bytes = new Uint8Array(await output.arrayBuffer())
  expect([...bytes.slice(0, 3)]).toEqual([239, 187, 191])
  expect(output.name).toBe('data_edited.csv')
  expect(await output.text()).toBe('001|=A1|\r\n\r\n')
})

it('decodes Windows-1252, UTF-16BE and Latin-1 consistently with the viewer', async () => {
  expect((await readCsvSource(new File([new Uint8Array([0x80, 0x2c, 0xe9])], 'data.csv'), view({ csv: { delimiter: 'comma', encoding: 'Windows-1252' } }))).document.rows).toEqual([['€', 'é']])
  expect((await readCsvSource(new File([new Uint8Array([0xfe, 0xff, 0, 65, 0, 44, 0, 66])], 'data.csv'), view({ csv: { delimiter: 'comma', encoding: 'UTF-16' } }))).document.rows).toEqual([['A', 'B']])
  expect((await readCsvSource(new File([new Uint8Array([0x80, 0x2c, 0x81])], 'data.csv'), view({ csv: { delimiter: 'comma', encoding: 'ISO-8859-1' } }))).document.rows).toEqual([['\u0080', '\u0081']])
})

it('rejects truncated files, unfinished quoting and editing limits without partial data', async () => {
  await expect(readCsvSource(new File(['a'], 'a.csv'), view({ truncated: true }))).rejects.toThrow('complete CSV')
  expect(() => parseCsv('a,"unfinished', ',')).toThrow('closing quote')
  expect(() => parseCsv('"a"b', ',')).toThrow('Unexpected text')
  expect(() => parseCsv(','.repeat(16_384), ',')).toThrow('16,384')
  expect(() => parseCsv('\n'.repeat(100_001), ',')).toThrow('100,000')
  expect(() => parseCsv(('x,'.repeat(2000) + '\n').repeat(1000), ',')).toThrow('2 million')
})

it('pastes rectangular ranges, expands the grid, clears ragged cells and preserves leading zeros', () => {
  const original = parseCsv('keep,old,old\nnext,old,old\n', ',')
  const next = pasteCells(original, { row: 1, column: 1 }, '007\t"line 1\nline 2"\r\n=SUM(A1)\t\r\n')
  expect(next.rows).toEqual([['keep', 'old', 'old'], ['next', '007', 'line 1\nline 2'], ['', '=SUM(A1)', '']])
  expect(original.rows[1]).toEqual(['next', 'old', 'old'])
  expect(pasteCells(original, { row: 0, column: 1 }, 'a\tb\nc\n').rows).toEqual([['keep', 'a', 'b'], ['next', 'c', '']])
  expect(() => pasteCells(original, { row: 99_999, column: 0 }, 'a\nb')).toThrow('100,000')
})

it('treats edits, pastes and structural operations as individual undo steps', () => {
  const original = parseCsv('a,b\nc,d', ',')
  let history: CsvHistory = { past: [], present: original, future: [] }
  const edited = setCsvCell(original, { row: 0, column: 1 }, 'new')
  history = commitCsv(history, edited)
  history = commitCsv(history, changeCsvStructure(history.present, 'row', 1))
  expect(history.present.rows).toEqual([['a', 'new'], ['', ''], ['c', 'd']])
  const inserted = history.present
  history = commitCsv(history, changeCsvStructure(history.present, 'column', 1))
  expect(history.present.rows[0]).toEqual(['a', '', 'new'])
  history = undoCsv(history)
  expect(history.present).toBe(inserted)
  history = redoCsv(history)
  expect(history.present.columns).toBe(3)
  history = undoCsv(undoCsv(undoCsv(history)))
  expect(history.present).toBe(original)
  history = commitCsv(history, setCsvCell(original, { row: 1, column: 1 }, 'branch'))
  expect(history.future).toEqual([])
  expect(commitCsv(history, setCsvCell(history.present, { row: 1, column: 1 }, 'branch'))).toBe(history)
})

it('deletes only the selected row or column and retains a usable minimum grid', () => {
  const original = parseCsv('a,b,c\nd\n', ',')
  expect(changeCsvStructure(original, 'column', 1, true).rows).toEqual([['a', 'c'], ['d', '']])
  expect(changeCsvStructure(original, 'row', 0, true).rows).toEqual([['d']])
  expect(() => changeCsvStructure(parseCsv('a', ','), 'row', 0, true)).toThrow('at least one')
  expect(() => changeCsvStructure(parseCsv('a', ','), 'column', 0, true)).toThrow('at least one')
})

describe('bounded history', () => {
  it('limits retained undo steps', () => {
    let history: CsvHistory = { past: [], present: parseCsv('a', ','), future: [] }
    for (let i = 0; i < 50; i++) history = commitCsv(history, setCsvCell(history.present, { row: 0, column: 0 }, String(i)))
    expect(history.past).toHaveLength(30)
  })
})

it('preserves separator hints and quotes first-row data that resembles a hint or BOM', async () => {
  const source = new File(['sep=^\nx^y^\n'], 'custom.csv')
  const csv = await readCsvSource(source, view({ csv: { delimiter: 'other', encoding: 'UTF-8' } }))
  const exported = csvEditedFile(csv.document, source, csv.separator, false, csv.separatorHint)
  expect(await exported.text()).toBe('sep=^\r\nx^y^\r\n')
  expect((await readCsvSource(exported, view({ csv: { delimiter: 'other', encoding: 'UTF-8' } }))).document).toEqual(csv.document)
  const hintData = parseCsv('"sep=;"\n', ',')
  expect(encodeCsv(hintData, ',')).toBe('"sep=;"\r\n')
  const doubleBom = await readCsvSource(new File(['\uFEFF\uFEFFdata'], 'bom.csv'), view())
  expect(doubleBom.document.rows).toEqual([['\uFEFFdata']])
  const bomData = { rows: [['\uFEFFdata']], columns: 1 }
  expect(parseCsv(encodeCsv(bomData, ','), ',')).toEqual(bomData)
})

it('keeps empty columns in exports after deleting the only full-width row', () => {
  const original = parseCsv('a,b,c\nd\n', ',')
  const edited = changeCsvStructure(original, 'row', 0, true)
  expect(parseCsv(encodeCsv(edited, ','), ',')).toEqual({ rows: [['d', '', '']], columns: 3 })
})
