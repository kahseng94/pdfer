import { checkCsvSize, parseCsv, type CsvDocument } from './csvEditor'
import { MAX_CSV_BYTES } from './spreadsheets'

export type CsvSort = { column: number; direction: 'asc' | 'desc'; mode: 'text' | 'number' }
export type CsvFilter = { column: number; operator: 'contains' | 'not-contains' | 'equals' | 'not-equals' | 'starts' | 'empty' | 'not-empty' | 'greater' | 'less'; value: string; matchCase: boolean }
export type CsvChange = { document: CsvDocument; count: number }
export type ReplaceOptions = { find: string; replacement: string; matchCase: boolean; wholeCell: boolean }

// Compare decimal strings without rounding long identifiers or changing their values.
type Decimal = { sign: number; digits: string; magnitude: bigint }
function decimal(text: string): Decimal | null {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(text.trim())
  if (!match || !(match[2] || match[3])) return null
  const digits = (match[2] + (match[3] ?? '')).replace(/^0+/, '')
  if (!digits) return { sign: 0, digits: '', magnitude: 0n }
  return { sign: match[1] === '-' ? -1 : 1, digits: digits.replace(/0+$/, ''), magnitude: BigInt(digits.length) + BigInt(match[4] ?? 0) - BigInt(match[3]?.length ?? 0) }
}
function compareDecimal(a: Decimal, b: Decimal) {
  if (a.sign !== b.sign) return a.sign - b.sign
  if (!a.sign) return 0
  if (a.magnitude !== b.magnitude) return (a.magnitude < b.magnitude ? -1 : 1) * a.sign
  for (let i = 0; i < Math.max(a.digits.length, b.digits.length); i++) {
    const difference = (a.digits.charCodeAt(i) || 48) - (b.digits.charCodeAt(i) || 48)
    if (difference) return difference * a.sign
  }
  return 0
}
function columnProblem(document: CsvDocument, columns: number[]) {
  if (columns.some((column) => !Number.isInteger(column) || column < 0 || column >= document.columns)) throw new Error('Choose an existing column.')
}
export function sortCsv(document: CsvDocument, rules: CsvSort[], header: boolean): CsvChange {
  if (!rules.length) throw new Error('Add a sort column.')
  columnProblem(document, rules.map((rule) => rule.column))
  const start = header ? 1 : 0
  const collator = new Intl.Collator('en', { sensitivity: 'variant' })
  const ordered = document.rows.slice(start).map((row, index) => ({ row, index,
    keys: rules.map((rule) => { const text = row[rule.column] ?? ''; return { text, number: rule.mode === 'number' ? decimal(text) : null } }),
  }))
  ordered.sort((a, b) => {
    for (let i = 0; i < rules.length; i++) {
      const left = a.keys[i], right = b.keys[i], direction = rules[i].direction === 'asc' ? 1 : -1
      // Blanks and nonnumeric values follow numbers, in either direction.
      if (!left.text || !right.text) { if (left.text !== right.text) return left.text ? -1 : 1; continue }
      if (rules[i].mode === 'number') {
        if (!!left.number !== !!right.number) return left.number ? -1 : 1
        if (left.number && right.number) {
          const result = compareDecimal(left.number, right.number)
          if (result) return result * direction
          continue
        }
      }
      const result = collator.compare(left.text, right.text)
      if (result) return result * direction
    }
    return a.index - b.index
  })
  const count = ordered.filter((entry, index) => entry.index !== index).length
  return { document: count ? { ...document, rows: [...document.rows.slice(0, start), ...ordered.map((entry) => entry.row)] } : document, count }
}

export function filterCsvRows(document: CsvDocument, filters: CsvFilter[], header: boolean): number[] {
  columnProblem(document, filters.map((filter) => filter.column))
  const prepared = filters.map((filter) => ({ ...filter, needle: filter.matchCase ? filter.value : filter.value.toLowerCase(), number: decimal(filter.value) }))
  for (const filter of prepared) if (['greater', 'less'].includes(filter.operator) && !filter.number) throw new Error('Enter a number for greater-than or less-than filters.')
  return document.rows.flatMap((row, index) => {
    if (header && index === 0) return [index]
    return prepared.every((filter) => {
      const raw = row[filter.column] ?? '', value = filter.matchCase ? raw : raw.toLowerCase()
      switch (filter.operator) {
        case 'contains': return value.includes(filter.needle)
        case 'not-contains': return !value.includes(filter.needle)
        case 'equals': return value === filter.needle
        case 'not-equals': return value !== filter.needle
        case 'starts': return value.startsWith(filter.needle)
        case 'empty': return raw === ''
        case 'not-empty': return raw !== ''
        case 'greater': case 'less': {
          const number = decimal(raw)
          return !!number && (filter.operator === 'greater' ? compareDecimal(number, filter.number!) > 0 : compareDecimal(number, filter.number!) < 0)
        }
      }
    }) ? [index] : []
  })
}

function mapCells(document: CsvDocument, rows: readonly number[], column: number | null, transform: (value: string) => string): CsvChange {
  if (column !== null) columnProblem(document, [column])
  let count = 0, growth = 0
  const next = document.rows.slice()
  for (const index of rows) {
    const original = document.rows[index]
    if (!original) continue
    let changed: string[] | null = null
    original.forEach((value, at) => {
      if (column !== null && column !== at) return
      const result = transform(value)
      if (result === value) return
      growth += result.length - value.length
      if (result.length > MAX_CSV_BYTES || growth > MAX_CSV_BYTES) throw new Error('These replacements are too large. Use a shorter replacement or fewer rows.')
      changed ??= original.slice(); changed[at] = result; count++
    })
    if (changed) next[index] = changed
  }
  return { document: count ? { ...document, rows: next } : document, count }
}
export function trimCsv(document: CsvDocument, rows: readonly number[], column: number | null): CsvChange {
  return mapCells(document, rows, column, (value) => value.trim())
}
export function deduplicateCsv(document: CsvDocument, rows: readonly number[], column: number | null): CsvChange {
  if (column !== null) columnProblem(document, [column])
  const seen = new Set<string>(), removed = new Set<number>()
  for (const index of rows) {
    const row = document.rows[index]
    if (!row) continue
    const key = column === null ? JSON.stringify(Array.from({ length: document.columns }, (_, at) => row[at] ?? '')) : row[column] ?? ''
    if (seen.has(key)) removed.add(index); else seen.add(key)
  }
  return { document: removed.size ? { ...document, rows: document.rows.filter((_, index) => !removed.has(index)) } : document, count: removed.size }
}
function literalPattern(find: string, matchCase: boolean) {
  return new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? 'gu' : 'giu')
}
export function csvMatcher(options: Pick<ReplaceOptions, 'find' | 'matchCase' | 'wholeCell'>): (value: string) => boolean {
  if (!options.find) return () => false
  if (options.wholeCell) {
    const find = options.matchCase ? options.find : options.find.toLowerCase()
    return (value) => (options.matchCase ? value : value.toLowerCase()) === find
  }
  const pattern = literalPattern(options.find, options.matchCase)
  return (value) => { pattern.lastIndex = 0; return pattern.test(value) }
}
export function csvValueMatches(value: string, options: Pick<ReplaceOptions, 'find' | 'matchCase' | 'wholeCell'>): boolean {
  return csvMatcher(options)(value)
}
export function replaceCsv(document: CsvDocument, rows: readonly number[], column: number | null, options: ReplaceOptions): CsvChange {
  if (!options.find) throw new Error('Enter text to find before replacing.')
  const pattern = literalPattern(options.find, options.matchCase), matches = csvMatcher(options)
  return mapCells(document, rows, column, (value) => options.wholeCell
    ? (matches(value) ? options.replacement : value)
    : value.replace(pattern, () => options.replacement))
}

/** Paste across visible rows only; hidden records never receive clipboard data. */
export function pasteFilteredCsv(document: CsvDocument, visible: number[], at: { row: number; column: number }, text: string): CsvDocument {
  if (text.length > MAX_CSV_BYTES) throw new Error('Paste less than 64 MB at a time.')
  const incoming = parseCsv(text, '\t')
  if (!incoming.rows.length) return document
  if (at.row + incoming.rows.length > visible.length) throw new Error('Clear filters to paste beyond the visible rows.')
  const width = Math.max(1, incoming.columns), columns = Math.max(document.columns, at.column + width)
  checkCsvSize(document.rows.length, columns)
  const rows = document.rows.slice()
  incoming.rows.forEach((values, offset) => {
    const index = visible[at.row + offset], row = [...rows[index]]
    while (row.length < at.column + width) row.push('')
    for (let column = 0; column < width; column++) row[at.column + column] = values[column] ?? ''
    rows[index] = row
  })
  return { rows, columns }
}
