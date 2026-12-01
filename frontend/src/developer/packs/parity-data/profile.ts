import { checkCsvSize, type CsvDocument } from '../../../lib/csvEditor'
import { labels } from './delimited'

const decimalPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
function numeric(raw: string) {
  const s = raw.trim(), n = Number(s)
  return decimalPattern.test(s) && Number.isFinite(n) ? n : null
}
function isoDate(raw: string) {
  const s = raw.trim()
  if (!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/i.test(s)) return null
  const day = new Date(s.slice(0, 10) + 'T00:00:00Z')
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== s.slice(0, 10)) return null
  const date = new Date(s)
  return Number.isFinite(date.getTime()) ? (s.length === 10 ? s : date.toISOString()) : null
}
function quantile(sorted: number[], p: number) {
  const ix = (sorted.length - 1) * p, lo = Math.floor(ix)
  const weight = ix - lo
  return sorted[lo] * (1 - weight) + sorted[Math.ceil(ix)] * weight
}
type NumericStats = { min: number; q1: number; median: number; mean: number; q3: number; max: number; sd: number; outliers: { row: number; value: number }[]; bins: [string, number][] }
export type Profile = { name: string; type: string; total: number; missing: number; unique: number; frequent: [string, number][]; stats: NumericStats | null }
export const displayNumber = (value: number) => Number(value.toPrecision(7)).toString()
export function profiles(doc: CsvDocument, header: boolean): Profile[] {
  const names = labels(doc, header), skip = header ? 1 : 0, total = Math.max(0, doc.rows.length - skip)
  return names.map((name, col) => {
    const freq = new Map<string, number>(), numbers: { row: number; value: number }[] = []
    let missing = 0, allDates = true, allBooleans = true
    for (let i = skip; i < doc.rows.length; i++) {
      const s = (doc.rows[i][col] ?? '').trim()
      if (!s) { missing++; continue }
      freq.set(s, (freq.get(s) || 0) + 1)
      const n = numeric(s)
      if (n !== null) numbers.push({ row: i + 1, value: n })
      allDates &&= isoDate(s) !== null
      allBooleans &&= /^(true|false)$/i.test(s)
    }
    const filled = total - missing
    const type = !filled ? 'Empty' : numbers.length === filled ? 'Number' : allBooleans ? 'Boolean' : allDates ? 'Date' : 'Text'
    const frequent = Array.from(freq).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10)
    let stats: NumericStats | null = null
    if (type === 'Number') {
      const sorted = numbers.map(r => r.value).sort((a, b) => a - b)
      const min = sorted[0], max = sorted[sorted.length - 1], q1 = quantile(sorted, 0.25), q3 = quantile(sorted, 0.75)
      const iqr = q3 - q1, median = quantile(sorted, 0.5)
      const scale = Math.max(1, Math.abs(min), Math.abs(max))
      const scaledMin = min / scale, scaledMax = max / scale
      const meanUnit = sorted.reduce((sum, n) => sum + (n / scale) / filled, 0)
      const mean = meanUnit * scale
      const sd = Math.sqrt(sorted.reduce((sum, n) => sum + (n / scale - meanUnit) ** 2 / filled, 0)) * scale
      const outliers = numbers.filter(({ value }) => value < q1 - 1.5 * iqr || value > q3 + 1.5 * iqr)
      const count = min === max ? 1 : Math.min(10, Math.ceil(Math.sqrt(filled)))
      const bins: [string, number][] = Array.from({ length: count }, (_, i) => [
        min === max ? displayNumber(min) : displayNumber((scaledMin + (scaledMax - scaledMin) * i / count) * scale) + ' – ' + displayNumber((scaledMin + (scaledMax - scaledMin) * (i + 1) / count) * scale), 0,
      ])
      for (const n of sorted) bins[min === max ? 0 : Math.min(count - 1, Math.floor((n / scale - scaledMin) / (scaledMax - scaledMin) * count))][1]++
      stats = { min, q1, median, mean, q3, max, sd, outliers, bins }
    }
    return { name, type, total, missing, unique: freq.size, frequent, stats }
  })
}
export const operations = ['Trim cells', 'Uppercase', 'Lowercase', 'Convert to number', 'Convert to boolean', 'Convert to ISO date', 'Rename column', 'Split column', 'Remove empty columns'] as const
export type Operation = typeof operations[number]
export function transform(doc: CsvDocument, header: boolean, col: number | null, op: Operation, argument: string): CsvDocument {
  if (col !== null && (col < 0 || col >= doc.columns)) throw new Error('Choose an existing column.')
  const skip = header ? 1 : 0
  if (op === 'Remove empty columns') {
    const keep = Array.from({ length: doc.columns }, (_, i) => i).filter(i => doc.rows.some((r, n) => n >= skip && r[i]?.trim()))
    if (!keep.length) throw new Error('Every column is empty. Keep at least one column in the editor.')
    if (keep.length === doc.columns) return doc
    return { columns: keep.length, rows: doc.rows.map(r => keep.map(i => r[i] ?? '')) }
  }
  if (op === 'Rename column') {
    if (!header || col === null || !argument.trim()) throw new Error('Choose one named column and enter its new name.')
    if (doc.rows[0].some((s, i) => i !== col && s === argument)) throw new Error('That column name is already in use.')
    const head = [...doc.rows[0]]; head[col] = argument
    return { ...doc, rows: [head, ...doc.rows.slice(1)] }
  }
  if (op === 'Split column') {
    if (col === null || !argument) throw new Error('Choose one column and enter its split character or text.')
    let width = 1
    const cells = doc.rows.map((r, i) => {
      if (i < skip) return []
      const parts = (r[col] ?? '').split(argument); width = Math.max(width, parts.length)
      checkCsvSize(doc.rows.length, doc.columns + width - 1)
      return parts
    })
    if (width === 1) return doc
    return { columns: doc.columns + width - 1, rows: doc.rows.map((r, i) => {
      const parts = Array.from({ length: width }, (_, j) => i < skip ? (r[col] || 'Column ' + (col + 1)) + ' ' + (j + 1) : cells[i][j] ?? '')
      return [...Array.from({ length: col }, (_, j) => r[j] ?? ''), ...parts, ...r.slice(col + 1)]
    }) }
  }
  function convert(s: string): string | null {
    if (op === 'Trim cells') return s.trim()
    if (op === 'Uppercase') return s.toUpperCase()
    if (op === 'Lowercase') return s.toLowerCase()
    const v = s.trim()
    if (!v) return ''
    if (op === 'Convert to ISO date') return isoDate(v)
    if (op === 'Convert to boolean') {
      if (/^(true|yes|1|on)$/i.test(v)) return 'true'
      if (/^(false|no|0|off)$/i.test(v)) return 'false'
      return null
    }
    if (/^[+-]?\d+$/.test(v)) return BigInt(v).toString()
    const n = numeric(v)
    if (n === 0 && /[1-9]/.test(v.split(/[eE]/)[0])) return null
    if (n === null || v.split(/[eE]/)[0].replace(/[^\d]/g, '').replace(/^0+|0+$/g, '').length > 15) return null
    return String(n)
  }
  let changed = false
  const rows = doc.rows.map((row, i) => i < skip ? row : row.map((value, j) => {
    if (col !== null && col !== j) return value
    const result = convert(value)
    if (result === null) throw new Error('Cannot convert row ' + (i + 1) + ', column ' + (j + 1) + ' without losing information.')
    if (result !== value) changed = true
    return result
  }))
  return changed ? { ...doc, rows } : doc
}
