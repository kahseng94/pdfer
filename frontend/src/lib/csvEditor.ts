import type { CellPosition, SheetView } from './sheetView'
import { MAX_CSV_BYTES } from './spreadsheets'

export type CsvDocument = { rows: string[][]; columns: number }
export type CsvSource = { document: CsvDocument; separator: string; separatorHint?: boolean }
export const MAX_EDIT_ROWS = 100_000
export const MAX_EDIT_COLUMNS = 16_384
export const MAX_EDIT_CELLS = 2_000_000
const LIMIT_ERROR = 'CSV editing supports up to 100,000 rows, 16,384 columns and 2 million cells. Split this file into smaller parts.'
export function checkCsvSize(rows: number, columns: number) {
  if (rows > MAX_EDIT_ROWS || columns > MAX_EDIT_COLUMNS || rows * columns > MAX_EDIT_CELLS) throw new Error(LIMIT_ERROR)
}

/** Complete CSV parsing, including blank records and trailing empty fields. Never returns a partial file. */
export function parseCsv(text: string, separator: string): CsvDocument {
  if (separator.length !== 1 || /["\r\n]/.test(separator)) throw new Error('This CSV separator cannot be edited.')
  const rows: string[][] = []
  let row: string[] = [], value = '', quoted = false, closed = false, started = false, columns = 0
  function field() { row.push(value); value = ''; closed = false; started = false; checkCsvSize(rows.length + 1, row.length) }
  function record() {
    // An empty physical line is a blank record, distinct from a quoted empty field.
    if (started || value || row.length || closed) field()
    rows.push(row); columns = Math.max(columns, row.length); row = []
    checkCsvSize(rows.length, columns)
  }
  for (let index = 0; index < text.length; index++) {
    const character = text[index]
    if (quoted) {
      if (character !== '"') value += character
      else if (text[index + 1] === '"') { value += '"'; index++ }
      else { quoted = false; closed = true }
    } else if (character === separator) field()
    else if (character === '\r' || character === '\n') {
      record()
      if (character === '\r' && text[index + 1] === '\n') index++
    } else if (closed) throw new Error('Unexpected text after a closing quote. Correct the CSV quoting before editing.')
    else if (character === '"' && !started) { quoted = true; started = true }
    else { value += character; started = true }
  }
  if (quoted) throw new Error('A quoted CSV field is missing its closing quote.')
  if (started || value || row.length || closed) record()
  return { rows, columns }
}

export async function readCsvSource(file: File, view: SheetView): Promise<CsvSource> {
  if (!view.csv || view.truncated) throw new Error('Only complete CSV files can be edited. Split this file into smaller parts.')
  if (file.size > MAX_CSV_BYTES) throw new Error('Choose a CSV file of 64 MB or smaller.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const encoding = view.csv.encoding
  let text: string
  if (encoding === 'ISO-8859-1') {
    const chunks: string[] = []
    for (let offset = 0; offset < bytes.length; offset += 16_384) chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 16_384)))
    text = chunks.join('')
  } else {
    const label = encoding === 'UTF-16' ? (bytes[0] === 0xfe ? 'utf-16be' : 'utf-16le') : encoding
    text = new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(bytes)
  }
  text = text.replace(/^\uFEFF/, '')
  const hint = /^sep=([^\r\n])(?:\r?\n|$)/i.exec(text)
  const separator = hint?.[1] ?? ({ comma: ',', semicolon: ';', tab: '\t', pipe: '|' } as Record<string, string>)[view.csv.delimiter]
  if (!separator) throw new Error('Choose a known separator before editing this CSV.')
  if (hint) text = text.slice(hint[0].length)
  const document = parseCsv(text, separator)
  if (!document.rows.length) document.rows.push([])
  document.columns = Math.max(1, document.columns)
  return { document, separator, separatorHint: !!hint }
}

/** Clipboard ranges use tab-separated cells and may contain quoted multiline values. */
export function pasteCells(document: CsvDocument, at: CellPosition, text: string): CsvDocument {
  if (text.length > MAX_CSV_BYTES) throw new Error('Paste less than 64 MB at a time.')
  const incoming = parseCsv(text, '\t')
  if (!incoming.rows.length) return document
  const height = Math.max(document.rows.length, at.row + incoming.rows.length)
  const columns = Math.max(document.columns, at.column + Math.max(1, incoming.columns))
  checkCsvSize(height, columns)
  const rows = document.rows.slice()
  while (rows.length < height) rows.push([])
  incoming.rows.forEach((values, index) => {
    const row = [...rows[at.row + index]]
    const width = Math.max(1, incoming.columns)
    while (row.length < at.column + width) row.push('')
    for (let column = 0; column < width; column++) row[at.column + column] = values[column] ?? ''
    rows[at.row + index] = row
  })
  return { rows, columns }
}

export function setCsvCell(document: CsvDocument, at: CellPosition, value: string): CsvDocument {
  if ((document.rows[at.row]?.[at.column] ?? '') === value) return document
  const rows = document.rows.slice(), row = [...(rows[at.row] ?? [])]
  while (row.length <= at.column) row.push('')
  row[at.column] = value; rows[at.row] = row
  return { ...document, rows }
}

export function changeCsvStructure(document: CsvDocument, axis: 'row' | 'column', index: number, remove = false): CsvDocument {
  const height = document.rows.length + (axis === 'row' ? (remove ? -1 : 1) : 0)
  const columns = document.columns + (axis === 'column' ? (remove ? -1 : 1) : 0)
  if (height < 1 || columns < 1) throw new Error('Keep at least one row and one column.')
  checkCsvSize(height, columns)
  if (axis === 'row') {
    const rows = document.rows.slice()
    if (remove) rows.splice(index, 1)
    else rows.splice(index, 0, Array(document.columns).fill(''))
    return { rows, columns }
  }
  return { columns, rows: document.rows.map((original) => {
    const row = [...original]
    // Explicit fields preserve inserted blank columns, including in ragged rows.
    while (row.length < document.columns) row.push('')
    if (remove) row.splice(index, 1)
    else row.splice(index, 0, '')
    return row
  }) }
}

export function encodeCsv(document: CsvDocument, separator: string): string {
  const needsWidth = document.columns > 1 && !document.rows.some((row) => row.length === document.columns)
  return document.rows.map((original, index) => {
    const row = needsWidth && index === 0 ? [...original, ...Array(document.columns - original.length).fill('')] : original
    return row.map((value) => value.includes(separator) || /["\r\n]/.test(value) || (row.length === 1 && !value)
      || (index === 0 && (value.startsWith('\uFEFF') || (row.length === 1 && /^sep=.$/i.test(value))))
    ? `"${value.replace(/"/g, '""')}"` : value).join(separator)
  }).join('\r\n') + '\r\n'
}

export function csvEditedFile(document: CsvDocument, source: File, separator: string, bom: boolean, separatorHint = false): File {
  const hint = separatorHint || ![',', ';', '\t', '|'].includes(separator) ? `sep=${separator}\r\n` : ''
  const file = new File([bom ? '\uFEFF' : '', hint, encodeCsv(document, separator)], `${source.name.replace(/\.(csv|tsv)$/i, '')}_edited.${separator === '\t' ? 'tsv' : 'csv'}`,
    { type: separator === '\t' ? 'text/tab-separated-values;charset=utf-8' : 'text/csv;charset=utf-8' })
  if (file.size > MAX_CSV_BYTES) throw new Error('The edited CSV exceeds 64 MB. Remove some data before exporting.')
  return file
}

export type CsvHistory = { past: CsvDocument[]; present: CsvDocument; future: CsvDocument[] }
function bounded(states: CsvDocument[]) {
  let cells = 0
  return states.slice(-30).reverse().filter((state, index) => { cells += state.rows.length * state.columns; return index === 0 || cells <= 4_000_000 }).reverse()
}
export function commitCsv(history: CsvHistory, next: CsvDocument): CsvHistory {
  return next === history.present ? history : { past: bounded([...history.past, history.present]), present: next, future: [] }
}
export function undoCsv(history: CsvHistory): CsvHistory {
  return history.past.length ? { past: history.past.slice(0, -1), present: history.past[history.past.length - 1], future: [history.present, ...history.future] } : history
}
export function redoCsv(history: CsvHistory): CsvHistory {
  return history.future.length ? { past: bounded([...history.past, history.present]), present: history.future[0], future: history.future.slice(1) } : history
}
