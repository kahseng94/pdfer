import { parseCsv } from '../../../lib/csvEditor'
import type { Runner } from '../../types'
import { converted, separators, sourceText, validateCsv } from './delimited'
import { displayNumber, profiles } from './profile'
import { CsvWorkspace } from './CsvWorkspace'

export const panels = { 'csv-studio': () => <CsvWorkspace studio />, 'csv-cleaner': () => <CsvWorkspace studio={false} /> }

export const runners: Record<string, Runner> = {}
for (const id of ['csv-to-tsv', 'tsv-to-csv', 'csv-delimiter-converter']) {
  runners[id] = async (v, files) => {
    const { text, separator, name } = await sourceText(v, files)
    return { file: converted(text, separator, separators[v.output], name) }
  }
}
runners['csv-validator'] = async (v, files) => {
  const { text, separator } = await sourceText(v, files)
  const { records, issues } = validateCsv(text, separator, v.header !== 'Data')
  return { text: issues.length ? issues.length + ' issues in ' + records + ' records' : 'Valid · ' + records + ' records',
    columns: ['Record', 'Line', 'Column', 'Issue'], rows: issues.map(i => [i.record, i.line, i.column, i.issue]) }
}
for (const id of ['csv-analyzer', 'csv-missing']) {
  runners[id] = async (v, files) => {
    const { text, separator } = await sourceText(v, files)
    const doc = parseCsv(text, separator)
    if (!doc.rows.length) throw new Error('Choose or paste a table containing at least one record.')
    const report = profiles(doc, v.header !== 'Data')
    if (id === 'csv-missing') return { columns: ['Column', 'Rows', 'Missing', 'Missing %', 'Present'],
      rows: report.map(p => [p.name, p.total, p.missing, (p.total ? 100 * p.missing / p.total : 0).toFixed(2), p.total - p.missing]) }
    return { columns: ['Column', 'Type', 'Rows', 'Missing', 'Distinct', 'Minimum', 'Mean', 'Median', 'Maximum', 'Std. deviation', 'Outliers (1.5 × IQR)', 'Most frequent values'],
      rows: report.map(p => [p.name, p.type, p.total, p.missing, p.unique,
        ...[p.stats?.min, p.stats?.mean, p.stats?.median, p.stats?.max, p.stats?.sd].map(n => n === undefined ? null : displayNumber(n)),
        p.stats?.outliers.length ?? null, p.frequent.map(([s, n]) => s + ' (' + n + ')').join(', ')]),
      text: JSON.stringify(report, null, 2) }
  }
}
