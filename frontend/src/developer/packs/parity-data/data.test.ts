import { expect, it } from 'vitest'
import { commitCsv, parseCsv, undoCsv } from '../../../lib/csvEditor'
import { converted, sniff, sourceText, validateCsv } from './delimited'
import { profiles, transform } from './profile'

it('converts headerless rows and preserves values, newlines, quotes and empty cells', async () => {
  const raw = '007|"a,b"|""\r\n8|"multiline\nquote ""here"""|\n'
  expect(sniff(raw)).toBe('|')
  const f = converted(raw, '|', ',', 'data.txt')
  expect(f.name).toBe('data_converted.csv')
  expect(parseCsv(await f.text(), ',')).toEqual(parseCsv(raw, '|'))
  expect((await sourceText({ input: 'sep=;\nx;y', delimiter: 'Auto' }, [])).separator).toBe(';')
  expect(await converted('', '\t', ',', 'empty.tsv').text()).toBe('')
})
it('aggregates quote errors, duplicate headers and widths with physical locations after multiline records', () => {
  const text = 'a,b,a\r\n"one\ntwo",x,y\nhello"x,q\n "q",z,9,10\n"bad"x,y,z\n"unclosed'
  const { issues, records } = validateCsv(text, ',', true)
  expect(records).toBe(6)
  expect(issues.map(i => [i.record, i.line, i.column, i.issue])).toEqual(expect.arrayContaining([
    [1, 1, 5, 'Duplicate header “a” (first in field 1)'], [3, 4, 6, 'Quote inside an unquoted field'],
    [3, 4, 1, 'Expected 3 fields, found 2'], [5, 6, 6, 'Unexpected text after closing quote'], [6, 7, 1, 'Unclosed quoted field'],
  ]))
  expect(validateCsv('1,1\n2,2\n', ',', false).issues).toEqual([])
})
it('profiles all columns, blanks, outliers and distributions', () => {
  const doc = parseCsv('n,flag,date,note\n1,true,2024-02-29,  \n2,false,2024-03-01,one\n2,true,,\n3,,,\n100,,,', ',')
  const report = profiles(doc, true)
  expect(report.map(p => p.type)).toEqual(['Number', 'Boolean', 'Date', 'Text'])
  expect(report[0].stats).toMatchObject({ median: 2, outliers: [{ row: 6, value: 100 }] })
  expect(report[0].stats!.bins.reduce((s, b) => s + b[1], 0)).toBe(5)
  expect(report[3]).toMatchObject({ total: 5, missing: 4, unique: 1 })
  expect(profiles(parseCsv('1\n2', ','), false)[0].total).toBe(2)
})
it('preserves undo and existing identifiers when cleaning whole columns', () => {
  const doc = parseCsv('Name,Amount,Flag,Empty\nAl Li,001,yes,\nBo,003,no,', ',')
  const cleaned = transform(doc, true, null, 'Remove empty columns', '')
  const split = transform(cleaned, true, 0, 'Split column', ' ')
  expect(split.rows[2]).toEqual(['Bo', '', '003', 'no'])
  expect(transform(split, true, 2, 'Convert to number', '').rows[1][2]).toBe('1')
  expect(transform(cleaned, true, 2, 'Convert to boolean', '').rows[2][2]).toBe('false')
  expect(undoCsv(commitCsv({ past: [], present: doc, future: [] }, cleaned)).present).toEqual(doc)
  expect(() => transform(doc, true, 0, 'Convert to number', '')).toThrow('row 2')
  expect(doc.rows[1]).toEqual(['Al Li', '001', 'yes', ''])
})
it('plots finite values at opposite ends of the floating point range', () => {
  const { stats } = profiles(parseCsv('n\n-1e308\n1e308', ','), true)[0]
  expect(stats?.mean).toBe(0)
  expect(stats?.bins.map(([, count]) => count)).toEqual([1, 1])
})
