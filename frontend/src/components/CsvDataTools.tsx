import { useState } from 'react'
import type { CsvDocument } from '../lib/csvEditor'
import type { CsvFilter, CsvSort } from '../lib/csvOperations'
import { columnName } from '../lib/sheetView'
import { FIELD } from './ui'

const BUTTON = 'rounded-md border border-zinc-300 px-2.5 py-1.5 text-sm hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800'
const OPERATORS: [CsvFilter['operator'], string][] = [['contains', 'Contains'], ['not-contains', 'Does not contain'], ['equals', 'Equals'], ['not-equals', 'Does not equal'], ['starts', 'Starts with'], ['empty', 'Is empty'], ['not-empty', 'Is not empty'], ['greater', 'Greater than (number)'], ['less', 'Less than (number)']]

export function CsvDataTools({ document, header, onHeader, filters, onFilters, onSort, onClean, scope, onScope, columnOnly, onColumnOnly, selectedColumn }: {
  document: CsvDocument; header: boolean; onHeader: (header: boolean) => void
  filters: CsvFilter[]; onFilters: (filters: CsvFilter[]) => void; onSort: (rules: CsvSort[]) => void
  onClean: (operation: 'trim' | 'duplicates') => void
  scope: 'visible' | 'all'; onScope: (scope: 'visible' | 'all') => void
  columnOnly: boolean; onColumnOnly: (only: boolean) => void; selectedColumn: number
}) {
  const [sorts, setSorts] = useState<CsvSort[]>([{ column: 0, direction: 'asc', mode: 'text' }])
  const [draftFilters, setDraftFilters] = useState<CsvFilter[]>(filters)
  const options = Array.from({ length: document.columns }, (_, column) => <option key={column} value={column}>{columnName(column)}{header && document.rows[0]?.[column] ? ` · ${document.rows[0][column].slice(0, 60)}` : ''}</option>)
  return <details className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
    <summary className="cursor-pointer text-sm font-medium">Sort, filter &amp; clean{filters.length > 0 && ` · ${filters.length} active filters`}</summary>
    <div className="mt-4 space-y-5">
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={header} onChange={(event) => onHeader(event.target.checked)} />First row contains column names</label>
      <p className="text-xs text-zinc-500">When enabled, the first row stays visible and is excluded from sorting, cleanup, and find/replace.</p>
      <fieldset className="space-y-2"><legend className="mb-2 text-sm font-medium">Sort rows</legend>
        {sorts.map((rule, index) => <div key={index} className="flex flex-wrap items-center gap-2">
          <span className="w-14 text-xs text-zinc-500">{index ? 'Then by' : 'Sort by'}</span>
          <select aria-label={`Sort column ${index + 1}`} className={`${FIELD} min-w-24 max-w-64 flex-1`} value={rule.column} onChange={(event) => setSorts(sorts.map((item, at) => at === index ? { ...item, column: Number(event.target.value) } : item))}>{options}</select>
          <select aria-label={`Sort order ${index + 1}`} className={FIELD} value={rule.direction} onChange={(event) => setSorts(sorts.map((item, at) => at === index ? { ...item, direction: event.target.value as CsvSort['direction'] } : item))}><option value="asc">Ascending</option><option value="desc">Descending</option></select>
          <select aria-label={`Sort type ${index + 1}`} className={FIELD} value={rule.mode} onChange={(event) => setSorts(sorts.map((item, at) => at === index ? { ...item, mode: event.target.value as CsvSort['mode'] } : item))}><option value="text">Text</option><option value="number">Number</option></select>
          <button type="button" className={BUTTON} aria-label={`Remove sort ${index + 1}`} disabled={sorts.length === 1} onClick={() => setSorts(sorts.filter((_, at) => at !== index))}>Remove</button>
        </div>)}
        <div className="flex gap-2"><button type="button" className={BUTTON} disabled={sorts.length >= 8} onClick={() => setSorts([...sorts, { column: Math.min(sorts.length, document.columns - 1), direction: 'asc', mode: 'text' }])}>Add sort column</button><button type="button" className={BUTTON} onClick={() => onSort(sorts)}>Apply sort</button></div>
        <p className="text-xs text-zinc-500">Sorts all data rows in the order above. Blank cells go last. Number sorting places other text after numbers. Equal rows keep their order.</p>
      </fieldset>
      <fieldset className="space-y-2"><legend className="mb-2 text-sm font-medium">Filter rows</legend>
        {draftFilters.map((rule, index) => <div key={index} className="flex flex-wrap items-center gap-2">
          <select aria-label={`Filter column ${index + 1}`} className={`${FIELD} min-w-24 max-w-64 flex-1`} value={rule.column} onChange={(event) => setDraftFilters(draftFilters.map((item, at) => at === index ? { ...item, column: Number(event.target.value) } : item))}>{options}</select>
          <select aria-label={`Filter condition ${index + 1}`} className={FIELD} value={rule.operator} onChange={(event) => setDraftFilters(draftFilters.map((item, at) => at === index ? { ...item, operator: event.target.value as CsvFilter['operator'] } : item))}>{OPERATORS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          {!['empty', 'not-empty'].includes(rule.operator) && <input aria-label={`Filter value ${index + 1}`} className={`${FIELD} min-w-24 flex-1`} value={rule.value} onChange={(event) => setDraftFilters(draftFilters.map((item, at) => at === index ? { ...item, value: event.target.value } : item))} />}
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" aria-label={`Filter match case ${index + 1}`} checked={rule.matchCase} onChange={(event) => setDraftFilters(draftFilters.map((item, at) => at === index ? { ...item, matchCase: event.target.checked } : item))} />Match case</label>
          <button type="button" className={BUTTON} aria-label={`Remove filter ${index + 1}`} onClick={() => setDraftFilters(draftFilters.filter((_, at) => at !== index))}>Remove</button>
        </div>)}
        <div className="flex flex-wrap gap-2"><button type="button" className={BUTTON} disabled={draftFilters.length >= 8} onClick={() => setDraftFilters([...draftFilters, { column: 0, operator: 'contains', value: '', matchCase: false }])}>Add filter</button><button type="button" className={BUTTON} onClick={() => onFilters(draftFilters)}>Apply filters</button><button type="button" className={BUTTON} disabled={!filters.length && !draftFilters.length} onClick={() => { setDraftFilters([]); onFilters([]) }}>Clear filters</button></div>
        <p className="text-xs text-zinc-500">Rows must match every condition. Filters hide rows without removing them. Row numbers show their positions in the full file.</p>
      </fieldset>
      <fieldset className="space-y-3"><legend className="mb-2 text-sm font-medium">Clean and replace</legend>
        <div className="flex flex-wrap gap-3">
          <label className="space-y-1 text-sm">Rows to change<select aria-label="Rows to change" className={`${FIELD} block`} value={scope} onChange={(event) => onScope(event.target.value as 'visible' | 'all')}><option value="visible">Visible data rows</option><option value="all">All data rows</option></select></label>
          <label className="space-y-1 text-sm">Columns to change<select aria-label="Columns to change" className={`${FIELD} block`} value={columnOnly ? 'selected' : 'all'} onChange={(event) => onColumnOnly(event.target.value === 'selected')}><option value="all">All columns</option><option value="selected">Selected column ({columnName(selectedColumn)})</option></select></label>
        </div>
        <div className="flex flex-wrap gap-2"><button type="button" className={BUTTON} onClick={() => onClean('trim')}>Trim whitespace</button><button type="button" className={BUTTON} onClick={() => onClean('duplicates')}>Remove duplicates</button></div>
        <p className="text-xs text-zinc-500">Trim removes whitespace at the start and end of values. Duplicates use exact, case-sensitive values across the chosen columns, keeping the first row in scope. Each action can be undone.</p>
      </fieldset>
    </div>
  </details>
}
