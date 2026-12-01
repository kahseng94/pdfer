import { useEffect, useMemo, useRef, useState } from 'react'
import { saveFile } from '../lib/api'
import { changeCsvStructure, commitCsv, csvEditedFile, pasteCells, redoCsv, setCsvCell, undoCsv, type CsvDocument, type CsvHistory, type CsvSource } from '../lib/csvEditor'
import { csvMatcher, deduplicateCsv, filterCsvRows, pasteFilteredCsv, replaceCsv, sortCsv, trimCsv, type CsvFilter, type CsvSort } from '../lib/csvOperations'
import { CsvDataTools } from './CsvDataTools'
import { CsvInsights } from '../developer/packs/parity-data/CsvInsights'
import { transform } from '../developer/packs/parity-data/profile'
import { useHandoff } from '../lib/handoff'
import { cellName, columnName, columnWidths, cellKey, type CellPosition, type SheetView } from '../lib/sheetView'
import { SheetGrid, type GridEditor } from './SheetGrid'
import { ErrorMessage, FIELD } from './ui'

type DraftCell = { cell: CellPosition; value: string }
const BUTTON = 'rounded-md border border-zinc-300 px-2.5 py-1.5 text-sm hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800'

export function CsvEditor({ file, source, onDirty, onClose, workspace }: { workspace?: 'studio' | 'cleaner'; file: File; source: CsvSource; onDirty: (dirty: boolean) => void; onClose: () => void }) {
  const [history, setHistory] = useState<CsvHistory>({ past: [], present: source.document, future: [] })
  const latest = useRef(history)
  const [saved, setSaved] = useState(source.document)
  const [draft, setDraft] = useState<DraftCell | null>(null)
  const draftRef = useRef(draft)
  const [selection, setSelected] = useState<CellPosition>({ row: 0, column: 0 })
  const [error, setError] = useState<string | null>(null)
  const [bom, setBom] = useState(true)
  const [query, setQuery] = useState('')
  const [header, setHeader] = useState(true)
  const [filters, setFilters] = useState<CsvFilter[]>([])
  const [controlsVersion, setControlsVersion] = useState(0)
  const [scope, setScope] = useState<'visible' | 'all'>('visible')
  const [columnOnly, setColumnOnly] = useState(false)
  const [replacement, setReplacement] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [wholeCell, setWholeCell] = useState(false)
  const [notice, setNotice] = useState('')
  const handoff = useHandoff()
  const document = history.present
  const visibleRows = useMemo(() => filterCsvRows(document, filters, header), [document, filters, header])
  const selected = { row: visibleRows.includes(selection.row) ? selection.row : visibleRows[0] ?? 0, column: Math.min(selection.column, document.columns - 1) }
  const hasSelection = visibleRows.length > 0
  const displayCell = (cell: CellPosition) => ({ ...cell, row: visibleRows.indexOf(cell.row) })
  const sourceCell = (cell: CellPosition) => ({ ...cell, row: visibleRows[cell.row] })
  const dirty = document !== saved || !!draft && (document.rows[draft.cell.row]?.[draft.cell.column] ?? '') !== draft.value
  useEffect(() => { onDirty(dirty) }, [dirty, onDirty])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function update(next: CsvHistory) { latest.current = next; setHistory(next) }
  function commit(next: CsvDocument) { update(commitCsv(latest.current, next)); setError(null); setNotice('') }
  function setEditing(next: DraftCell | null) { draftRef.current = next; setDraft(next) }
  function finish(move?: 'up' | 'down' | 'next' | 'previous') {
    const edit = draftRef.current
    if (!edit) return
    commit(setCsvCell(latest.current.present, edit.cell, edit.value)); setEditing(null)
    if (move) {
      const current = latest.current.present
      const visible = filterCsvRows(current, filters, header)
      if (!visible.length) return
      let row = visible.indexOf(edit.cell.row), column = edit.cell.column
      if (row < 0) row = Math.min(visibleRows.indexOf(edit.cell.row), visible.length - 1)
      else if (move === 'up') row--; else if (move === 'down') row++
      else if (move === 'next') { column++; if (column === current.columns && row < visible.length - 1) { column = 0; row++ } }
      else { column--; if (column < 0 && row > 0) { column = current.columns - 1; row-- } }
      setSelected({ row: visible[Math.max(0, Math.min(visible.length - 1, row))], column: Math.max(0, Math.min(current.columns - 1, column)) })
    }
  }
  function select(cell: CellPosition) { finish(); setSelected(cell) }
  function selectVisible(cell: CellPosition) { select(sourceCell(cell)) }
  function resetColumns() { setFilters([]); setControlsVersion((value) => value + 1) }
  function attempt(action: () => void) {
    try { action(); setError(null) } catch (reason) { setError((reason as Error).message) }
  }
  function changeStructure(axis: 'row' | 'column', index: number, remove = false) {
    finish()
    attempt(() => {
      const next = changeCsvStructure(latest.current.present, axis, index, remove)
      commit(next)
      if (axis === 'column') resetColumns()
      setSelected({ row: Math.min(axis === 'row' ? index : selected.row, next.rows.length - 1), column: Math.min(axis === 'column' ? index : selected.column, next.columns - 1) })
    })
  }
  function travel(redo: boolean) {
    finish()
    const next = redo ? redoCsv(latest.current) : undoCsv(latest.current)
    if (next.present.columns !== latest.current.present.columns) resetColumns()
    update(next)
    setSelected((cell) => ({ row: Math.min(cell.row, next.present.rows.length - 1), column: Math.min(cell.column, next.present.columns - 1) }))
    setError(null); setNotice('')
  }
  const editor: GridEditor = {
    cell: draft ? displayCell(draft.cell) : null, value: draft?.value ?? '',
    start(cell, initial) { const at = sourceCell(cell); finish(); setSelected(at); setEditing({ cell: at, value: initial ?? latest.current.present.rows[at.row]?.[at.column] ?? '' }) },
    change(value) { if (draftRef.current) setEditing({ ...draftRef.current, value }) },
    finish, cancel: () => setEditing(null), undo: () => travel(false), redo: () => travel(true),
    clear(cell) { const at = sourceCell(cell); finish(); commit(setCsvCell(latest.current.present, at, '')) },
    paste(cell, text) {
      finish()
      attempt(() => commit(filters.length ? pasteFilteredCsv(latest.current.present, visibleRows, cell, text) : pasteCells(latest.current.present, cell, text)))
    },
  }
  const view: SheetView = useMemo(() => ({ sheets: [{ name: file.name, hidden: false }], sheet: 0, ...document, rows: visibleRows.map((row) => document.rows[row]), truncated: false, formulas: [], values: [], csv: null }), [file.name, document, visibleRows])
  const widths = useMemo(() => columnWidths(document), [document])
  function scopedRows(current: CsvDocument) {
    return (scope === 'visible' ? filterCsvRows(current, filters, header) : current.rows.map((_, row) => row)).filter((row) => !header || row !== 0)
  }
  const matches = useMemo(() => {
    const rows = (scope === 'visible' ? visibleRows : document.rows.map((_, row) => row)).filter((row) => !header || row !== 0)
    const found: CellPosition[] = []
    if (!query) return found
    const matchesValue = csvMatcher({ find: query, matchCase, wholeCell })
    for (const row of rows) for (let column = 0; column < document.rows[row].length; column++) {
      if (columnOnly && column !== selected.column) continue
      if (matchesValue(document.rows[row][column])) {
        found.push({ row, column }); if (found.length >= 10_000) return found
      }
    }
    return found
  }, [document, visibleRows, scope, header, query, matchCase, wholeCell, columnOnly, selected.column])
  const visibleIndexes = useMemo(() => new Map(visibleRows.map((row, index) => [row, index])), [visibleRows])
  const matchKeys = useMemo(() => new Set(matches.flatMap((cell) => { const row = visibleIndexes.get(cell.row); return row === undefined ? [] : [cellKey(view, { ...cell, row })] })), [matches, view, visibleIndexes])
  function nextMatch(back = false) {
    const shownMatches = matches.filter((cell) => visibleIndexes.has(cell.row))
    if (!shownMatches.length) return
    const index = shownMatches.findIndex((cell) => cell.row === selected.row && cell.column === selected.column)
    select(shownMatches[index < 0 ? (back ? shownMatches.length - 1 : 0) : (index + (back ? -1 : 1) + shownMatches.length) % shownMatches.length])
  }
  function applyFilters(next: CsvFilter[]) {
    finish()
    attempt(() => { filterCsvRows(latest.current.present, next, header); setFilters(next); setNotice('') })
  }
  function applySort(rules: CsvSort[]) {
    finish()
    attempt(() => {
      const result = sortCsv(latest.current.present, rules, header)
      commit(result.document); setSelected({ row: header && result.document.rows.length > 1 ? 1 : 0, column: selected.column })
      setNotice(result.count ? `Sorted data rows. ${result.count} rows changed position.` : 'Rows are already in this order.')
    })
  }
  function clean(operation: 'trim' | 'duplicates') {
    finish()
    attempt(() => {
      const current = latest.current.present, rows = scopedRows(current), column = columnOnly ? selected.column : null
      const result = operation === 'trim' ? trimCsv(current, rows, column) : deduplicateCsv(current, rows, column)
      commit(result.document)
      setNotice(operation === 'trim' ? `Trimmed whitespace in ${result.count} cells.` : `Removed ${result.count} duplicate rows; kept the first occurrence.`)
    })
  }
  function replace(all: boolean) {
    finish()
    attempt(() => {
      const current = latest.current.present, rows = scopedRows(current)
      const targets = all ? rows : rows.includes(selected.row) ? [selected.row] : []
      const result = replaceCsv(current, targets, all && !columnOnly ? null : selected.column, { find: query, replacement, matchCase, wholeCell })
      commit(result.document); setNotice(`Replaced text in ${result.count} cells.`)
    })
  }
  function exportFile(send = false, filtered = false) {
    finish()
    attempt(() => {
      const current = latest.current.present
      const document = filtered ? { ...current, rows: filterCsvRows(current, filters, header).map((row) => current.rows[row]) } : current
      let output = csvEditedFile(document, file, source.separator, bom, source.separatorHint)
      if (filtered) output = new File([output], output.name.replace(/_edited\.(csv|tsv)$/, '_filtered.$1'), { type: output.type })
      if (send) { handoff?.send('csv-excel', output); setNotice('Opened the edited data in CSV to Excel.') }
      else { saveFile(output); if (!filtered) setSaved(current); setNotice(`Downloaded ${output.name}.`) }
    })
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="min-w-0"><p className="truncate font-medium">{file.name}</p><p className="text-sm text-zinc-500">{document.rows.length.toLocaleString()} rows × {document.columns.toLocaleString()} columns · {dirty ? 'Changes not downloaded' : 'No changes pending'}</p></div>
      <button type="button" onClick={onClose} className={BUTTON}>Choose another file</button>
    </div>
    <p className="text-sm text-zinc-500">Double-click a cell, press Enter or F2, or start typing to edit. Enter saves the cell; Escape cancels. Alt+Enter adds a line break. Paste a spreadsheet range into a selected cell. Values stay as text.</p>
    <div role="toolbar" aria-label="CSV editing" className="flex flex-wrap gap-2">
      <button type="button" className={BUTTON} disabled={!history.past.length && !draft} onClick={() => travel(false)}>Undo</button>
      <button type="button" className={BUTTON} disabled={!history.future.length} onClick={() => travel(true)}>Redo</button>
      <button type="button" className={BUTTON} disabled={!hasSelection} onClick={() => editor.start(displayCell(selected))}>Edit cell {cellName(selected)}</button>
      <button type="button" className={BUTTON} disabled={!hasSelection} onClick={() => changeStructure('row', selected.row)}>Insert row above</button>
      <button type="button" className={BUTTON} disabled={!hasSelection} onClick={() => changeStructure('row', selected.row + 1)}>Insert row below</button>
      <button type="button" className={BUTTON} disabled={!hasSelection || document.rows.length === 1} onClick={() => changeStructure('row', selected.row, true)}>Delete row</button>
      <button type="button" className={BUTTON} disabled={!hasSelection} onClick={() => changeStructure('column', selected.column)}>Insert column left</button>
      <button type="button" className={BUTTON} disabled={!hasSelection} onClick={() => changeStructure('column', selected.column + 1)}>Insert column right</button>
      <button type="button" className={BUTTON} disabled={!hasSelection || document.columns === 1} onClick={() => changeStructure('column', selected.column, true)}>Delete column</button>
    </div>
    {workspace && <CsvInsights doc={document} header={header} studio={workspace === 'studio'} onTransform={(operation, column, argument) => {
      finish()
      attempt(() => {
        const current = latest.current.present
        const next = transform(current, header, column, operation, argument)
        if (next.columns !== current.columns) resetColumns()
        commit(next)
        setNotice(next === current ? 'No cells changed.' : 'Applied ' + operation.toLowerCase() + '.')
      })
    }} />}
    <CsvDataTools key={controlsVersion} document={document} header={header} onHeader={(value) => { finish(); setHeader(value) }} filters={filters} onFilters={applyFilters} onSort={applySort} onClean={clean}
      scope={scope} onScope={setScope} columnOnly={columnOnly} onColumnOnly={setColumnOnly} selectedColumn={selected.column} />
    {filters.length > 0 && <p role="status" className="text-sm text-zinc-500">Showing {visibleRows.length - (header ? 1 : 0)} of {document.rows.length - (header ? 1 : 0)} data rows{header ? ' plus the header' : ''}. Download CSV includes hidden rows; Download filtered CSV includes the matching rows{header ? ' and header' : ''}.</p>}
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex flex-1 items-center gap-2 text-sm">Find<input aria-label="Find in CSV" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); nextMatch(event.shiftKey) } }} className={`${FIELD} min-w-0 flex-1`} /></label>
      {query && <><span className="text-sm text-zinc-500">{matches.length === 10_000 ? '10,000+' : matches.length} matches</span><button type="button" className={BUTTON} disabled={!matches.length} onClick={() => nextMatch(true)}>Previous match</button><button type="button" className={BUTTON} disabled={!matches.length} onClick={() => nextMatch()}>Next match</button></>}
    </div>
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <label className="flex flex-1 items-center gap-2">Replace with<input aria-label="Replace with" value={replacement} onChange={(event) => setReplacement(event.target.value)} className={`${FIELD} min-w-0 flex-1`} /></label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={matchCase} onChange={(event) => setMatchCase(event.target.checked)} />Match case</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={wholeCell} onChange={(event) => setWholeCell(event.target.checked)} />Match entire cell</label>
      <button type="button" className={BUTTON} disabled={!query || !hasSelection} onClick={() => replace(false)}>Replace cell</button>
      <button type="button" className={BUTTON} disabled={!query} onClick={() => replace(true)}>Replace all</button>
    </div>
    <p className="text-xs text-zinc-500">Find/replace uses literal text in {scope === 'visible' ? 'visible' : 'all'} data rows and {columnOnly ? `column ${columnName(selected.column)}` : 'all columns'}. Change the scope under Sort, filter &amp; clean. Match navigation visits visible rows. Replace all includes every match in scope, even beyond the 10,000 shown.</p>
    {error && <ErrorMessage>{error}</ErrorMessage>}
    <div className="flex items-start gap-3 rounded-lg border border-zinc-200 p-3 text-sm dark:border-zinc-800"><span className="font-mono text-zinc-500">{hasSelection ? cellName(selected) : ''}</span><output aria-label="Selected cell" className="max-h-24 overflow-auto break-words whitespace-pre-wrap">{hasSelection ? document.rows[selected.row]?.[selected.column] ?? '' : 'No rows match these filters.'}</output></div>
    <SheetGrid view={view} widths={widths} label="Editable CSV cells" selected={hasSelection ? displayCell(selected) : null} onSelect={selectVisible} matches={matchKeys} current={null} editor={hasSelection ? editor : undefined} rowNumbers={visibleRows.map((row) => row + 1)} />
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={() => exportFile()} className="rounded-md bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700">Download {source.separator === '\t' ? 'TSV' : 'CSV'}</button>
      {filters.length > 0 && <button type="button" className={BUTTON} disabled={visibleRows.length <= (header ? 1 : 0)} onClick={() => exportFile(false, true)}>Download filtered CSV</button>}
      {handoff && <button type="button" onClick={() => exportFile(true)} className={BUTTON}>Open in CSV to Excel</button>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={bom} onChange={(event) => setBom(event.target.checked)} />Mark UTF-8 for Excel</label>
    </div>
    <p className="text-xs text-zinc-500">Exports use UTF-8 and the original separator. Download your changes before closing; CSV edits are kept in this session.</p>
    {notice && <p role="status" className="text-sm text-zinc-500">{notice}</p>}
  </div>
}
