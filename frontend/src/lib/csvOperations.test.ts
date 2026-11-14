import { describe, expect, it } from 'vitest'
import { commitCsv, parseCsv, undoCsv } from './csvEditor'
import { csvValueMatches, deduplicateCsv, filterCsvRows, pasteFilteredCsv, replaceCsv, sortCsv, trimCsv, type CsvFilter } from './csvOperations'
const filter = (patch: Partial<CsvFilter> = {}): CsvFilter => ({ column: 0, operator: 'contains', value: '', matchCase: false, ...patch })

describe('sorting', () => {
  it('sorts by several columns while preserving the header, ties and original values', () => {
    const document = parseCsv('Group,Amount,ID\nb,2,x\na,10,001\na,2,002\na,2,003\n', ',')
    const result = sortCsv(document, [{ column: 0, direction: 'asc', mode: 'text' }, { column: 1, direction: 'desc', mode: 'number' }], true)
    expect(result.document.rows).toEqual([['Group', 'Amount', 'ID'], ['a', '10', '001'], ['a', '2', '002'], ['a', '2', '003'], ['b', '2', 'x']])
    expect(document.rows[1]).toEqual(['b', '2', 'x'])
    expect(sortCsv(result.document, [{ column: 0, direction: 'asc', mode: 'text' }, { column: 1, direction: 'desc', mode: 'number' }], true).document).toBe(result.document)
    expect(sortCsv(parseCsv('z\na', ','), [{ column: 0, direction: 'asc', mode: 'text' }], false).document.rows).toEqual([['a'], ['z']])
  })
  it('orders arbitrary precision decimals, negative values and exponents, with blanks last', () => {
    const document = parseCsv('Value\n9007199254740993\n9007199254740992\n1.05\n1.5\n-2\n-10\n1e1000\n0\ntext\n""\n', ',')
    const rules = [{ column: 0, direction: 'asc' as const, mode: 'number' as const }]
    expect(sortCsv(document, rules, true).document.rows.slice(1).map((row) => row[0])).toEqual(['-10', '-2', '0', '1.05', '1.5', '9007199254740992', '9007199254740993', '1e1000', 'text', ''])
    expect(sortCsv(document, [{ ...rules[0], direction: 'desc' }], true).document.rows.slice(-2)).toEqual([['text'], ['']])
    expect(sortCsv(parseCsv('1.2\n1.20\n12e-1', ','), rules, false).count).toBe(0)
  })
})

describe('filtering and mapped paste', () => {
  const document = parseCsv('Name,Score\nAlice,10\nBob,2\nalice,20\n,\n', ',')
  it('combines rules with AND, preserves the header, and handles case and numbers', () => {
    expect(filterCsvRows(document, [filter({ value: 'alice' }), filter({ column: 1, operator: 'greater', value: '15' })], true)).toEqual([0, 3])
    expect(filterCsvRows(document, [filter({ operator: 'equals', value: 'Alice', matchCase: true })], true)).toEqual([0, 1])
    expect(filterCsvRows(document, [filter({ operator: 'empty' })], false)).toEqual([4])
    expect(filterCsvRows(document, [filter({ operator: 'not-empty' })], false)).toEqual([0, 1, 2, 3])
    expect(filterCsvRows(document, [filter({ operator: 'not-contains', value: 'a' })], true)).toEqual([0, 2, 4])
    expect(filterCsvRows(document, [filter({ operator: 'not-equals', value: 'alice' })], true)).toEqual([0, 2, 4])
    expect(filterCsvRows(document, [filter({ operator: 'starts', value: 'Al' })], true)).toEqual([0, 1, 3])
    expect(filterCsvRows(document, [filter({ column: 1, operator: 'less', value: '10' })], true)).toEqual([0, 2])
    expect(() => filterCsvRows(document, [filter({ operator: 'greater', value: 'oops' })], true)).toThrow('Enter a number')
  })
  it('pastes into visible rows without touching hidden data and rejects overflowing pastes', () => {
    const visible = [0, 1, 3]
    const result = pasteFilteredCsv(document, visible, { row: 1, column: 0 }, 'Changed\t001\nOther\t002')
    expect(result.rows[1]).toEqual(['Changed', '001'])
    expect(result.rows[2]).toBe(document.rows[2])
    expect(result.rows[3]).toEqual(['Other', '002'])
    expect(() => pasteFilteredCsv(document, visible, { row: 2, column: 0 }, 'a\nb')).toThrow('Clear filters')
  })
})

it('trims only the chosen cells and preserves internal whitespace and ragged rows', () => {
  const document = parseCsv('Header,A\n  x  y  , keep \n\tz\t\n', ',')
  const result = trimCsv(document, [1, 2], 0)
  expect(result.count).toBe(2)
  expect(result.document.rows).toEqual([['Header', 'A'], ['x  y', ' keep '], ['z']])
  expect(trimCsv(result.document, [1, 2], 0).document).toBe(result.document)
  expect(undoCsv(commitCsv({ past: [], present: document, future: [] }, result.document)).present).toBe(document)
})

it('deduplicates exact rows or one key column, keeping the first scoped occurrence', () => {
  const document = parseCsv('Key,Value\na,1\nb,2\na,1\nA,1\na,3\n', ',')
  expect(deduplicateCsv(document, [1, 2, 3, 4, 5], null).document.rows).toEqual([document.rows[0], document.rows[1], document.rows[2], document.rows[4], document.rows[5]])
  expect(deduplicateCsv(document, [1, 2, 3, 4, 5], 0).count).toBe(2)
  // Hidden rows are neither removed nor used to decide which visible row is first.
  expect(deduplicateCsv(document, [3, 5], 0).document.rows).toEqual(document.rows.slice(0, 5))
  expect(deduplicateCsv({ columns: 2, rows: [[], [''], ['', '']] }, [0, 1, 2], null).document.rows).toEqual([[]])
})

it('replaces literal text with literal replacement, with case, whole-cell and scope controls', () => {
  const document = parseCsv('Label,Value\nCat cat,CAT\n[a].*,cat\n', ',')
  const options = { find: 'cat', replacement: '$&\\x', matchCase: false, wholeCell: false }
  expect(replaceCsv(document, [1], 0, options).document.rows[1]).toEqual(['$&\\x $&\\x', 'CAT'])
  expect(replaceCsv(document, [1, 2], null, { ...options, matchCase: true }).count).toBe(2)
  expect(replaceCsv(document, [1, 2], null, { ...options, wholeCell: true }).count).toBe(2)
  expect(replaceCsv(document, [2], 0, { ...options, find: '[a].*', replacement: '' }).document.rows[2]).toEqual(['', 'cat'])
  expect(replaceCsv(document, [1], null, { ...options, find: 'missing' }).document).toBe(document)
  expect(() => replaceCsv(document, [1], null, { ...options, find: '' })).toThrow('Enter text')
  expect(csvValueMatches('  ', { find: ' ', matchCase: true, wholeCell: false })).toBe(true)
})

it('replaces every scoped match beyond the search display limit in one change', () => {
  const document = { columns: 1, rows: Array.from({ length: 10_005 }, () => ['cat']) }
  const result = replaceCsv(document, document.rows.map((_, row) => row), null, { find: 'cat', replacement: 'dog', matchCase: true, wholeCell: true })
  expect(result.count).toBe(10_005)
  expect(result.document.rows[10_004]).toEqual(['dog'])
  expect(undoCsv(commitCsv({ past: [], present: document, future: [] }, result.document)).present).toBe(document)
})
