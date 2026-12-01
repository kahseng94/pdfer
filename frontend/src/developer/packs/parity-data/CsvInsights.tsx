import { useMemo, useState } from 'react'
import { FIELD } from '../../../components/ui'
import type { CsvDocument } from '../../../lib/csvEditor'
import { displayNumber, operations, profiles, type Operation } from './profile'
import { labels } from './delimited'

type Props = { doc: CsvDocument; header: boolean; studio: boolean; onTransform(op: Operation, col: number | null, argument: string): void }
const css = FIELD + ' block px-2 py-1'
export function CsvInsights({ doc, header, studio, onTransform }: Props) {
  const [op, setOp] = useState<Operation>('Trim cells'), [col, setCol] = useState('all'), [argument, setArgument] = useState('')
  const [chart, setChart] = useState(0), [kind, setKind] = useState('Value frequency')
  const names = labels(doc, header)
  const report = useMemo(() => studio ? profiles(doc, header) : [], [doc, header, studio])
  const active = report[Math.min(report.length - 1, chart)]
  const data = kind === 'Numeric distribution' && active?.stats ? active.stats.bins : active?.frequent || []
  const max = Math.max(1, ...data.map(row => row[1]))
  const selectedCol = col === 'all' ? null : Math.min(Number(col), doc.columns - 1)
  return <section className="space-y-4 rounded-lg border p-3 text-sm">
    {studio && <>
      <h3 className="font-medium">Column profile</h3>
      <div className="max-h-80 overflow-auto"><table className="w-full text-left"><thead><tr>{['Column', 'Type', 'Missing', 'Missing %', 'Distinct', 'Min', 'Mean', 'Median', 'Max', 'Outliers'].map(x => <th className="pr-3" key={x}>{x}</th>)}</tr></thead>
        <tbody>{report.map((p, i) => <tr key={i}>{[p.name, p.type, p.missing, p.total ? (100 * p.missing / p.total).toFixed(1) : '0', p.unique,
          ...([p.stats?.min, p.stats?.mean, p.stats?.median, p.stats?.max].map(n => n === undefined ? '—' : displayNumber(n))), p.stats?.outliers.length ?? '—'].map((s, j) => <td className="pr-3" key={j}>{s}</td>)}</tr>)}</tbody>
      </table></div>
      <div className="flex flex-wrap gap-3"><label>Chart column<select className={css} value={Math.min(chart, names.length - 1)} onChange={e => setChart(Number(e.target.value))}>{names.map((s, i) => <option key={i} value={i}>{s}</option>)}</select></label>
        <label>Chart<select className={css} value={active?.stats ? kind : 'Value frequency'} onChange={e => setKind(e.target.value)}><option>Value frequency</option><option disabled={!active?.stats}>Numeric distribution</option></select></label></div>
      {data.length ? <figure className="space-y-1" aria-label={'Distribution for ' + active.name}>{data.map(([label, n], i) => <div className="grid grid-cols-[minmax(6rem,1fr)_2fr_auto] items-center gap-2" key={i}><span className="truncate" title={label}>{label}</span><meter className="w-full" min={0} max={max} value={n} aria-label={label} /><span>{n}</span></div>)}</figure> : <p>No values to chart.</p>}
    </>}
    <div className="flex flex-wrap items-end gap-3"><label>Column transformation<select className={css} value={op} onChange={e => setOp(e.target.value as Operation)}>{operations.map(x => <option key={x}>{x}</option>)}</select></label>
      {op !== 'Remove empty columns' && <label>Apply to<select className={css} value={selectedCol ?? 'all'} onChange={e => setCol(e.target.value)}><option value="all">All columns</option>{names.map((n, i) => <option key={i} value={i}>{n}</option>)}</select></label>}
      {(op === 'Split column' || op === 'Rename column') && <label>{op === 'Split column' ? 'Split on' : 'New column name'}<input className={css} value={argument} onChange={e => setArgument(e.target.value)} /></label>}
      <button className="rounded border px-3 py-2" onClick={() => onTransform(op, selectedCol, argument)}>Apply transformation</button>
    </div>
  </section>
}
