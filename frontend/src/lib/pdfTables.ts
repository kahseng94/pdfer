// Tables found in a PDF's text, and the CSV files made from the ones chosen.

import { strToU8, zipSync } from 'fflate'
import { encodeCsv } from './csvEditor'
import { toSpec } from './ranges'

export type TableMode = 'lines' | 'text'

/** `bbox` is left, top, right, bottom in points from the displayed page's top-left corner. */
export type PdfTable = { page: number; index: number; bbox: [number, number, number, number]; pageSize: [number, number]; rows: string[][] }
export type TableScan = { pages: number; searched: number[]; tables: PdfTable[]; noText: number[] }

export type TableFormat = 'xlsx' | 'csv'
export type TableExport = { format: TableFormat; combine: boolean; header: boolean; bom: boolean }

/** Pages pdfplumber reads per request; the backend enforces the same limit. */
export const MAX_TABLE_PAGES = 200
/** The CSV to Excel converter makes one sheet per file and takes at most this many. */
export const MAX_WORKBOOK_TABLES = 50

export const tableKey = (table: Pick<PdfTable, 'page' | 'index'>) => `${table.page}:${table.index}`
export const tableLabel = (table: Pick<PdfTable, 'page' | 'index'>) => `Page ${table.page} table ${table.index}`
export const tableColumns = (rows: readonly (readonly string[])[]) => rows.reduce((most, row) => Math.max(most, row.length), 0)

function sameRow(a: readonly string[] | undefined, b: readonly string[] | undefined) {
  return !!a && !!b && a.length === b.length && a.every((value, i) => value === b[i])
}

/**
 * The rows of `tables` one after another, as one table. With `header`, a later
 * table that starts with the same row as the first (a header repeated on each
 * page) has that row left out.
 */
export function combineTables(tables: readonly PdfTable[], header: boolean): string[][] {
  const [first, ...rest] = tables
  if (!first) return []
  const rows = [...first.rows]
  for (const table of rest) rows.push(...(header && sameRow(table.rows[0], first.rows[0]) ? table.rows.slice(1) : table.rows))
  return rows
}

/** UTF-8 CSV text with every row as wide as the widest, so spreadsheet apps line the columns up. */
export function tableCsvText(rows: readonly (readonly string[])[], bom: boolean): string {
  const columns = Math.max(1, tableColumns(rows))
  const padded = rows.map((row) => row.length < columns ? [...row, ...Array<string>(columns - row.length).fill('')] : [...row])
  return (bom ? '﻿' : '') + encodeCsv({ rows: padded, columns }, ',')
}

function csvFile(text: string, name: string) {
  return new File([text], name, { type: 'text/csv;charset=utf-8' })
}

/**
 * The CSV files to convert into a workbook: one per table, named for the
 * sheet it becomes, or one called "Tables" when combined.
 */
export function workbookSources(tables: readonly PdfTable[], options: Pick<TableExport, 'combine' | 'header'>): File[] {
  if (options.combine) return [csvFile(tableCsvText(combineTables(tables, options.header), false), 'Tables.csv')]
  return tables.map((table) => csvFile(tableCsvText(table.rows, false), `${tableLabel(table)}.csv`))
}

/** One CSV, or a ZIP of one CSV per table, named after the PDF. */
export function csvDownload(tables: readonly PdfTable[], stem: string, options: Omit<TableExport, 'format'>): File {
  if (options.combine) return csvFile(tableCsvText(combineTables(tables, options.header), options.bom), `${stem}_tables.csv`)
  const name = (table: PdfTable) => `${stem}_p${table.page}_table${table.index}.csv`
  if (tables.length === 1) return csvFile(tableCsvText(tables[0].rows, options.bom), name(tables[0]))
  const entries = Object.fromEntries(tables.map((table) => [name(table), strToU8(tableCsvText(table.rows, options.bom))]))
  return new File([zipSync(entries, { level: 6 })], `${stem}_tables.zip`, { type: 'application/zip' })
}

export function pdfStem(file: File) {
  return file.name.replace(/\.pdf$/i, '') || 'document'
}

/** Which searched pages have no text layer, as scans usually don't. */
export function noTextSentence({ searched, noText }: Pick<TableScan, 'searched' | 'noText'>) {
  if (noText.length === searched.length) return searched.length === 1 ? 'This page has no text, so it looks scanned.' : 'These pages have no text, so they look scanned.'
  return noText.length === 1 ? `Page ${noText[0]} has no text, so it looks scanned.` : `Pages ${toSpec(noText)} have no text, so they look scanned.`
}
