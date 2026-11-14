import { unzipSync, strFromU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import { combineTables, csvDownload, pdfStem, tableCsvText, tableKey, tableLabel, workbookSources, type PdfTable } from './pdfTables'

const table = (page: number, index: number, rows: string[][]): PdfTable => ({ page, index, bbox: [0, 0, 10, 10], pageSize: [100, 100], rows })
const head = ['Date', 'Amount']
const first = table(1, 1, [head, ['1 May', '10.00']])
const second = table(2, 1, [head, ['2 May', '5,50']])
const third = table(3, 2, [['3 May', '1'], ['4 May']])

describe('combineTables', () => {
  it('joins rows and keeps a header repeated on later pages once', () => {
    expect(combineTables([first, second, third], true)).toEqual([head, ['1 May', '10.00'], ['2 May', '5,50'], ['3 May', '1'], ['4 May']])
  })
  it('keeps every row when the first row is not a header', () => {
    expect(combineTables([first, second], false)).toEqual([...first.rows, ...second.rows])
    expect(combineTables([], true)).toEqual([])
  })
})

describe('CSV text', () => {
  it('pads short rows, quotes what needs quoting, and adds a marker on request', () => {
    expect(tableCsvText([['a', 'b, c'], ['line\nbreak']], false)).toBe('a,"b, c"\r\n"line\nbreak",\r\n')
    expect(tableCsvText([['x', 'y']], true)).toBe('﻿x,y\r\n')
    expect(tableCsvText([['say "hi"', '']], false)).toBe('"say ""hi""",\r\n')
  })
})

it('names tables by page and position', () => {
  expect(tableKey(third)).toBe('3:2')
  expect(tableLabel(third)).toBe('Page 3 table 2')
  expect(pdfStem(new File([], 'Report.PDF'))).toBe('Report')
  expect(pdfStem(new File([], '.pdf'))).toBe('document')
})

it('makes one workbook source per table, named for its sheet, or one when combined', async () => {
  const sources = workbookSources([first, third], { combine: false, header: true })
  expect(sources.map((file) => file.name)).toEqual(['Page 1 table 1.csv', 'Page 3 table 2.csv'])
  expect(await sources[1].text()).toBe('3 May,1\r\n4 May,\r\n')
  const [combined] = workbookSources([first, second], { combine: true, header: true })
  expect(combined.name).toBe('Tables.csv')
  expect(await combined.text()).toBe('Date,Amount\r\n1 May,10.00\r\n2 May,"5,50"\r\n')
})

describe('csvDownload', () => {
  it('saves one table, or the combined tables, as a single CSV', async () => {
    const one = csvDownload([third], 'report', { combine: false, header: true, bom: true })
    expect(one.name).toBe('report_p3_table2.csv')
    expect(one.type).toBe('text/csv;charset=utf-8')
    expect(new Uint8Array(await one.arrayBuffer()).slice(0, 3)).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]))
    const both = csvDownload([first, second], 'report', { combine: true, header: true, bom: false })
    expect(both.name).toBe('report_tables.csv')
    expect(await both.text()).toBe('Date,Amount\r\n1 May,10.00\r\n2 May,"5,50"\r\n')
  })

  it('bundles several tables in a ZIP', async () => {
    const zip = csvDownload([first, third], 'report', { combine: false, header: true, bom: false })
    expect(zip.name).toBe('report_tables.zip')
    expect(zip.type).toBe('application/zip')
    const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()))
    expect(Object.keys(entries)).toEqual(['report_p1_table1.csv', 'report_p3_table2.csv'])
    expect(strFromU8(entries['report_p3_table2.csv'])).toBe('3 May,1\r\n4 May,\r\n')
  })
})
