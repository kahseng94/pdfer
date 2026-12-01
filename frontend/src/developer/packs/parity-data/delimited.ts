import { checkCsvSize, encodeCsv, parseCsv, type CsvDocument } from '../../../lib/csvEditor'
import { decodeText } from '../../../lib/markdown'
import { MAX_CSV_BYTES } from '../../../lib/spreadsheets'
import type { FormValues } from '../../types'

export const separators: Record<string, string> = { Comma: ',', Semicolon: ';', Tab: '\t', Pipe: '|' }
export async function sourceText(values: FormValues, files: File[]) {
  const file = files[0]
  if (file && file.size > MAX_CSV_BYTES) throw new Error('Choose a CSV file of up to 64 MiB.')
  const source = (file ? decodeText(await file.arrayBuffer()).text : values.input || '').replace(/^\uFEFF/, '')
  if (source.length > MAX_CSV_BYTES) throw new Error('Use at most 64 MiB of delimited text.')
  const hint = /^sep=([,;|\t])(?:\r\n|\r|\n)/i.exec(source)
  const text = hint ? source.slice(hint[0].length) : source
  return { text, separator: separators[values.delimiter] ?? hint?.[1] ?? sniff(text), name: file?.name ?? 'table.csv' }
}
/** Compare consistent widths in up to 32 logical records, ignoring quoted delimiters. */
export function sniff(text: string) {
  const seps = Object.values(separators), records: number[][] = []
  let counts = seps.map(() => 0), quoted = false, fieldStart = true
  for (let i = 0; i < text.length && records.length < 32; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') i++
      else if (c === '"') quoted = false
      continue
    }
    if (c === '"' && fieldStart) { quoted = true; fieldStart = false; continue }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++
      records.push(counts); counts = seps.map(() => 0); fieldStart = true; continue
    }
    const index = seps.indexOf(c)
    fieldStart = index >= 0
    if (index >= 0) counts[index]++
  }
  if (counts.some(Boolean)) records.push(counts)
  let best = 0, score = 0
  seps.forEach((_sep, i) => {
    const frequencies = new Map<number, number>()
    for (const row of records) if (row[i]) frequencies.set(row[i], (frequencies.get(row[i]) ?? 0) + 1)
    for (const [width, n] of frequencies) {
      const s = n * 1000 + Math.min(width, 999)
      if (s > score) { best = i; score = s }
    }
  })
  return seps[best]
}
export function converted(text: string, input: string, output: string, name: string) {
  const doc = parseCsv(text, input)
  const data = doc.rows.length ? encodeCsv(doc, output) : ''
  const ext = output === '\t' ? '.tsv' : '.csv'
  return new File([data], name.replace(/\.[^.]+$/, '') + '_converted' + ext, { type: output === '\t' ? 'text/tab-separated-values;charset=utf-8' : 'text/csv;charset=utf-8' })
}
type Issue = { line: number; column: number; record: number; issue: string }
/** Recover at field/record boundaries to report independent errors with physical locations. */
export function validateCsv(text: string, sep: string, header: boolean) {
  const issues: Issue[] = []
  let row: string[] = [], locations: [number, number][] = [], value = '', quoted = false, closed = false, started = false
  let line = 1, column = 1, fieldLine = 1, fieldColumn = 1, firstLine = 1, record = 1, width = -1
  function report(issue: string, atLine = line, atColumn = column) { issues.push({ line: atLine, column: atColumn, record, issue }) }
  function field() {
    row.push(value); locations.push([fieldLine, fieldColumn]); value = ''; closed = false; started = false
    checkCsvSize(record, row.length)
  }
  function end() {
    field()
    if (record === 1) {
      width = row.length
      if (header) {
        const seen = new Map<string, number>()
        row.forEach((label, i) => {
          const name = label.trim()
          if (!name) report('Empty header', ...locations[i])
          else if (seen.has(name)) report('Duplicate header “' + name + '” (first in field ' + seen.get(name) + ')', ...locations[i])
          else seen.set(name, i + 1)
        })
      }
    } else if (row.length !== width) report('Expected ' + width + ' fields, found ' + row.length, firstLine, 1)
    record++; row = []; locations = []
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i], newline = c === '\r' || c === '\n'
    if (newline) {
      const crlf = c === '\r' && text[i + 1] === '\n'
      if (quoted) value += crlf ? '\r\n' : c
      else end()
      if (crlf) i++
      line++; column = 1
      if (!quoted) { firstLine = line; fieldLine = line; fieldColumn = 1 }
      continue
    }
    if (quoted) {
      if (c !== '"') value += c
      else if (text[i + 1] === '"') { value += '"'; i++; column++ }
      else { quoted = false; closed = true }
    } else if (c === sep) { field(); fieldLine = line; fieldColumn = column + 1 }
    else if (c === '"' && !started) { quoted = true; started = true }
    else {
      if (closed) { report('Unexpected text after closing quote'); closed = false }
      else if (c === '"') report('Quote inside an unquoted field')
      value += c; started = true
    }
    column++
  }
  if (quoted) report('Unclosed quoted field', fieldLine, fieldColumn)
  if (started || row.length || closed) end()
  if (record === 1) report('No records found', 1, 1)
  return { records: record - 1, issues }
}
export function labels(doc: CsvDocument, header: boolean) {
  return Array.from({ length: doc.columns }, (_, i) => header && doc.rows[0]?.[i]?.trim() || 'Column ' + (i + 1))
}
