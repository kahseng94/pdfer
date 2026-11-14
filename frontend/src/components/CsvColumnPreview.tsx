import type { CsvColumnType, CsvColumnTypes, CsvConversionPreview } from '../lib/spreadsheets'
import { columnName } from '../lib/sheetView'
import { FIELD } from './ui'

export function CsvColumnPreview({ entry, types, current, busy, onType, onPage }: {
  entry: CsvConversionPreview['files'][number]; types: CsvColumnTypes; current: boolean; busy: boolean
  onType: (column: number, type: CsvColumnType) => void; onPage: (start: number) => void
}) {
  const count = Math.max(0, Math.min(20, entry.columns - entry.startColumn))
  const columns = Array.from({ length: count }, (_, index) => entry.startColumn + index)
  return <section aria-label={`${entry.source} column types`} className="space-y-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="font-medium">{entry.source}</h3><p className="text-xs text-zinc-500">{entry.rows.toLocaleString()} rows · {entry.columns.toLocaleString()} columns · {entry.encoding}</p></div>
      <div className="flex items-center gap-2 text-sm">
        <button type="button" disabled={busy || entry.startColumn === 0} aria-label={`Previous columns for ${entry.source}`} onClick={() => onPage(Math.max(0, entry.startColumn - 20))} className="text-rose-600 disabled:text-zinc-400">Previous columns</button>
        <span className="text-xs text-zinc-500">{count ? `${columnName(entry.startColumn)}–${columnName(entry.startColumn + count - 1)}` : 'No columns'}</span>
        <button type="button" disabled={busy || entry.startColumn + count >= entry.columns} aria-label={`Next columns for ${entry.source}`} onClick={() => onPage(entry.startColumn + 20)} className="text-rose-600 disabled:text-zinc-400">Next columns</button>
      </div>
    </div>
    {!current && <p role="status" className="text-sm text-zinc-500">Settings changed. Preview columns again to check these choices before converting.</p>}
    <div className="overflow-x-auto rounded border border-zinc-200 dark:border-zinc-800">
      <table aria-label={`${entry.source} conversion preview`} className="min-w-full text-left text-sm">
        <thead><tr><th className="p-2 text-xs text-zinc-500">Row</th>{columns.map((column, index) => <th key={column} className="min-w-44 max-w-64 space-y-1 border-l border-zinc-200 p-2 align-top dark:border-zinc-800">
          <span className="block truncate text-xs font-normal text-zinc-500">{columnName(column)}{entry.labels[index] && ` · ${entry.labels[index]}`}</span>
          <select aria-label={`${entry.source} column ${columnName(column)} type`} className={`${FIELD} block w-full font-normal`} value={types[String(column)] ?? 'auto'} onChange={(event) => onType(column, event.target.value as CsvColumnType)}>
            <option value="auto">Auto</option><option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="boolean">Boolean</option>
          </select>
        </th>)}</tr></thead>
        {current && <tbody>{entry.samples.map((sample) => <tr key={sample.row} className="border-t border-zinc-200 dark:border-zinc-800"><th className="p-2 align-top text-xs font-normal text-zinc-500">{sample.row}</th>{columns.map((column, index) => {
          const cell = sample.cells[index]
          return <td key={column} className="max-w-64 border-l border-zinc-200 p-2 align-top break-words whitespace-pre-wrap dark:border-zinc-800">
            <span className="block text-xs text-zinc-500">{cell?.raw || '(empty)'}</span>
            <span className={`block ${cell?.error ? 'text-red-700 dark:text-red-400' : ''}`}>{cell?.type ?? 'blank'}{cell?.value && ` → ${cell.value}`}</span>
            {cell?.error && <span className="block text-xs text-red-700 dark:text-red-400">{cell.error}</span>}
            {cell?.shortened && <span className="block text-xs text-zinc-500">Long value shortened in this preview.</span>}
          </td>
        })}</tr>)}</tbody>}
      </table>
    </div>
    {current && <p className="text-xs text-zinc-500">First {entry.samples.length} rows shown. All {entry.rows.toLocaleString()} rows checked.</p>}
    {current && entry.invalid > 0 && <div role="alert" className="space-y-1 text-sm text-red-700 dark:text-red-400">
      <p>{entry.invalid.toLocaleString()} values do not match their column types. Correct the source values or change the type, then preview again.</p>
      <ul className="max-h-48 list-inside list-disc overflow-auto text-xs">{entry.errors.map((error) => <li key={`${error.row}-${error.column}`}>Row {error.row}, column {columnName(error.column)}: {error.message}</li>)}</ul>
      {entry.invalid > entry.errors.length && <p className="text-xs">Showing the first {entry.errors.length} problems.</p>}
    </div>}
  </section>
}
