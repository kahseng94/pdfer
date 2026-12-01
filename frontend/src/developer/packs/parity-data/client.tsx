import { useEffect, useRef, useState } from 'react'
import { CsvEditor } from '../../../components/CsvEditor'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'
import { parseCsv, type CsvSource } from '../../../lib/csvEditor'
import { type Runner } from '../../types'
import { converted, separators, sourceText, validateCsv } from './delimited'
import { displayNumber, profiles } from './profile'

const example = 'Name,Region,Sales\nAvery,West,100\nKai,East,120\nSam,West,\nJo,West,150\nDee,East,950'
function Workspace({ studio }: { studio: boolean }) {
  const [input, setInput] = useState(''), [delimiter, setDelimiter] = useState('Auto')
  const [opened, setOpened] = useState<{ file: File; source: CsvSource } | null>(null)
  const [dirty, setDirty] = useState(false), [confirm, setConfirm] = useState(false), [error, setError] = useState('')
  const revision = useRef(0)
  useEffect(() => () => { revision.current++ }, [])
  async function open(text: string, file?: File) {
    const tick = ++revision.current
    setError('')
    try {
      const data = await sourceText({ input: text, delimiter }, file ? [file] : [])
      const document = parseCsv(data.text, data.separator)
      if (!document.rows.length || !document.columns) throw new Error('Choose or paste a table containing at least one cell.')
      if (revision.current === tick) { setOpened({ file: file ?? new File([text], 'table.csv'), source: { document, separator: data.separator } }); setDirty(false); setConfirm(false) }
    } catch (e) { if (revision.current === tick) setError((e as Error).message) }
  }
  if (opened) return <div className="space-y-3">
    {confirm && <div role="alert" className="flex flex-wrap gap-3 rounded border p-3">Discard changes and open another table?
      <button onClick={() => { setOpened(null); setConfirm(false) }}>Discard changes</button><button onClick={() => setConfirm(false)}>Keep editing</button></div>}
    <CsvEditor file={opened.file} source={opened.source} workspace={studio ? 'studio' : 'cleaner'} onDirty={setDirty} onClose={() => { if (dirty) setConfirm(true); else setOpened(null) }} />
  </div>
  return <div className="space-y-3" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void open('', f) }}>
    <label className="block">Input delimiter<select className={FIELD + ' block px-3 py-1'} value={delimiter} onChange={e => setDelimiter(e.target.value)}>{['Auto', ...Object.keys(separators)].map(x => <option key={x}>{x}</option>)}</select></label>
    <label className="block rounded border border-dashed p-4">Open or drop a CSV or TSV file<input type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" className="block py-2" onChange={e => { const f = e.target.files?.[0]; if (f) void open('', f); e.target.value = '' }} /></label>
    <label className="block">Paste delimited text<textarea className={FIELD + ' block min-h-28 w-full p-2 font-mono text-sm'} value={input} onChange={e => setInput(e.target.value)} /></label>
    <div className="flex flex-wrap items-center gap-4"><Button className="w-auto" disabled={!input} onClick={() => void open(input)}>Open pasted table</Button><button onClick={() => void open(example)}>Open example</button></div>
    {error && <ErrorMessage>{error}</ErrorMessage>}
  </div>
}
export const panels = { 'csv-studio': () => <Workspace studio />, 'csv-cleaner': () => <Workspace studio={false} /> }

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
