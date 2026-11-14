import { useEffect, useMemo, useRef, useState } from 'react'
import { csvToExcel, findTables } from '../lib/api'
import { pickFiles } from '../lib/files'
import { useHandoff, useReceive } from '../lib/handoff'
import { pdfPassword } from '../lib/passwords'
import { closePdf, formatSize, type PDFDocumentProxy } from '../lib/pdf'
import {
  csvDownload, MAX_TABLE_PAGES, MAX_WORKBOOK_TABLES, noTextSentence, pdfStem, tableColumns, tableKey, tableLabel, workbookSources,
  type PdfTable, type TableFormat, type TableMode, type TableScan,
} from '../lib/pdfTables'
import { pagesIn, parseSpec } from '../lib/ranges'
import { useResult } from '../lib/result'
import { usePdfLoader } from '../lib/usePdfLoader'
import { useWindowDrop } from '../lib/windowDrop'
import { Dropzone } from './Dropzone'
import { PageThumbnail } from './PageThumbnail'
import { ResultCard } from './ResultCard'
import { Button, DropOverlay, ErrorMessage } from './ui'

const PREVIEW_ROWS = 6

const MODES: { value: TableMode; label: string; hint: string }[] = [
  { value: 'lines', label: 'Ruled tables', hint: 'Cells are drawn with lines or borders' },
  { value: 'text', label: 'Tables without lines', hint: 'Columns are lined up by spacing, as in many statements' },
]
const FORMATS: { value: TableFormat; label: string; hint: string }[] = [
  { value: 'xlsx', label: 'Excel workbook', hint: 'One sheet per table, with real numbers and dates' },
  { value: 'csv', label: 'CSV', hint: 'Plain text that any app can import; several tables come in a ZIP' },
]

function choiceClass(on: boolean) {
  return `cursor-pointer rounded-lg border px-3 py-2.5 has-focus-visible:outline-2 has-focus-visible:outline-rose-600 ${
    on ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/30' : 'border-zinc-200 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700'
  }`
}

function TablePreview({ doc, table, checked, onToggle }: { doc: PDFDocumentProxy; table: PdfTable; checked: boolean; onToggle: () => void }) {
  const [width, height] = table.pageSize
  const [left, top, right, bottom] = table.bbox
  const columns = tableColumns(table.rows)
  const label = tableLabel(table)
  return (
    <li className="rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={checked} onChange={onToggle} className="mt-1 accent-rose-600" aria-label={`Include ${label}`} />
        <span className="relative inline-block shrink-0" aria-hidden="true">
          <PageThumbnail doc={doc} pageNumber={table.page} width={56} aspect={width / height} />
          <span className="absolute border-2 border-rose-500 bg-rose-500/15" style={{
            left: `${(left / width) * 100}%`, top: `${(top / height) * 100}%`,
            width: `${((right - left) / width) * 100}%`, height: `${((bottom - top) / height) * 100}%`,
          }} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{label}</span>
          <span className="block text-sm text-zinc-500">{table.rows.length} {table.rows.length === 1 ? 'row' : 'rows'} × {columns} columns</span>
        </span>
      </label>
      <div className="mt-2 max-h-56 overflow-auto rounded border border-zinc-200 dark:border-zinc-800">
        <table className="w-full border-collapse text-xs" aria-label={`${label} preview`}>
          <tbody>
            {table.rows.slice(0, PREVIEW_ROWS).map((row, r) => <tr key={r} className={r === 0 ? 'bg-zinc-50 font-medium dark:bg-zinc-800/60' : ''}>
              {Array.from({ length: columns }, (_, c) => <td key={c} title={row[c]} className="max-w-[12rem] truncate border-b border-r border-zinc-200 px-2 py-1 dark:border-zinc-800">{row[c] ?? ''}</td>)}
            </tr>)}
          </tbody>
        </table>
      </div>
      {table.rows.length > PREVIEW_ROWS && <p className="mt-1 text-xs text-zinc-500">and {table.rows.length - PREVIEW_ROWS} more {table.rows.length - PREVIEW_ROWS === 1 ? 'row' : 'rows'}</p>}
    </li>
  )
}

export function TablesTool({ active = true }: { active?: boolean }) {
  const [file, setFile] = useState<File | null>(null)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [spec, setSpec] = useState('')
  const [mode, setMode] = useState<TableMode>('lines')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [format, setFormat] = useState<TableFormat>('xlsx')
  const [combine, setCombine] = useState(false)
  const [header, setHeader] = useState(true)
  const [detectTypes, setDetectTypes] = useState(true)
  const [bom, setBom] = useState(true)
  const [busy, setBusy] = useState<'find' | 'export' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const documentRef = useRef<PDFDocumentProxy | null>(null)
  const request = useRef<AbortController | null>(null)
  const version = useRef(0)
  const loader = usePdfLoader()
  const handoff = useHandoff()
  const scan = useResult<TableScan>([file, spec, mode])
  const chosen = useMemo(() => scan.value?.tables.filter((table) => selected.has(tableKey(table))) ?? [], [scan.value, selected])
  const result = useResult<File>([scan.value, chosen.map(tableKey).join(), format, combine, header, detectTypes, bom])

  useEffect(() => () => {
    version.current += 1
    request.current?.abort()
    closePdf(documentRef.current)
  }, [])

  function reset() {
    version.current += 1
    request.current?.abort()
    loader.cancel()
    closePdf(documentRef.current)
    documentRef.current = null
    setFile(null)
    setDoc(null)
    setSpec('')
    setSelected(new Set())
    setBusy(null)
    setError(null)
    scan.clear()
    result.clear()
  }

  async function open(next: File) {
    reset()
    const current = version.current
    setFile(next)
    try {
      const loaded = await loader.load(next)
      if (version.current !== current) { closePdf(loaded); return }
      documentRef.current = loaded
      setDoc(loaded)
    } catch (err) {
      if (version.current === current) setError((err as Error).message)
    }
  }

  function take(files: File[]) {
    const [next] = pickFiles(files, 'pdf').wanted
    if (next) void open(next)
  }
  const dragging = useWindowDrop(take, active)
  useReceive('pdf-tables', take)

  const total = doc?.numPages ?? 0
  const { ranges, invalid } = useMemo(() => parseSpec(spec, total), [spec, total])
  const pageCount = spec.trim() ? pagesIn(ranges).size : total
  const tooManyPages = pageCount > MAX_TABLE_PAGES
  const tooManySheets = format === 'xlsx' && !combine && chosen.length > MAX_WORKBOOK_TABLES

  async function run<T>(kind: 'find' | 'export', work: (signal: AbortSignal) => Promise<T>, done: (value: T) => void) {
    const current = version.current
    const controller = new AbortController()
    request.current = controller
    setBusy(kind)
    setError(null)
    try {
      const value = await work(controller.signal)
      if (version.current === current && !controller.signal.aborted) done(value)
    } catch (err) {
      if (version.current === current && !controller.signal.aborted) setError((err as Error).message)
    } finally {
      if (version.current === current) setBusy(null)
      if (request.current === controller) request.current = null
    }
  }

  function find() {
    if (!file || !doc || busy || invalid.length || tooManyPages || (spec.trim() && !pageCount)) return
    const finish = scan.begin()
    void run('find', (signal) => findTables(file, spec.trim(), mode, signal), (found) => {
      setSelected(new Set(found.tables.map(tableKey)))
      finish(found)
    })
  }

  function exportTables() {
    if (!file || busy || !chosen.length || tooManySheets) return
    const finish = result.begin()
    const stem = pdfStem(file)
    void run('export', async (signal) => {
      if (format === 'csv') return csvDownload(chosen, stem, { combine, header, bom })
      const { file: workbook } = await csvToExcel(workbookSources(chosen, { combine, header }), { delimiter: 'comma', detectTypes, header }, signal)
      return new File([workbook], `${stem}_tables.xlsx`, { type: workbook.type })
    }, finish)
  }

  function toggle(table: PdfTable) {
    const key = tableKey(table)
    const next = new Set(selected)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setSelected(next)
  }

  const overlay = dragging && <DropOverlay label="Drop a PDF to find its tables" />
  if (!file) return <>{overlay}<Dropzone title="Choose a PDF with tables" onFiles={take} /></>

  const found = scan.value
  const tableWord = (n: number) => `${n} ${n === 1 ? 'table' : 'tables'}`

  return (
    <div className="space-y-5">
      {overlay}
      <div className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
        {doc && <div className="shrink-0"><PageThumbnail doc={doc} pageNumber={1} width={40} /></div>}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{file.name}</p>
          <p className="text-sm text-zinc-500">{doc ? `${total} ${total === 1 ? 'page' : 'pages'} · ` : ''}{formatSize(file.size)}</p>
        </div>
        <button type="button" onClick={reset} className="shrink-0 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">Choose another file</button>
      </div>
      {!doc && !error && <p role="status" className="text-sm text-zinc-500">Opening PDF…</p>}

      {doc && <fieldset disabled={!!busy} className="space-y-4 disabled:opacity-60">
        <legend className="sr-only">Where to look for tables</legend>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Kind of table</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {MODES.map((option) => <label key={option.value} className={choiceClass(mode === option.value)}>
              <input type="radio" name="table-mode" checked={mode === option.value} onChange={() => setMode(option.value)} className="sr-only" />
              <span className="block font-medium">{option.label}</span>
              <span className="block text-sm text-zinc-500">{option.hint}</span>
            </label>)}
          </div>
        </fieldset>
        <div>
          <label htmlFor="table-pages" className="text-sm font-medium">Pages</label>
          <input
            id="table-pages" value={spec} onChange={(e) => setSpec(e.target.value)} placeholder={`All ${total} pages`}
            autoComplete="off" spellCheck={false} aria-invalid={invalid.length > 0 || tooManyPages} aria-describedby="table-pages-hint"
            className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/30 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          />
          <p id="table-pages-hint" className="mt-1 text-sm text-zinc-500">
            {invalid.length > 0 ? <span className="text-amber-700 dark:text-amber-400">Not valid for this {total}-page file: {invalid.join(', ')}</span>
              : tooManyPages ? <span className="text-amber-700 dark:text-amber-400">Look at up to {MAX_TABLE_PAGES} pages at a time. Enter a range such as 1-{MAX_TABLE_PAGES}.</span>
                : 'Leave empty for every page, or enter ranges like 1-3, 5.'}
          </p>
        </div>
      </fieldset>}

      {doc && !found && <div className="tool-actions space-y-2">
        <Button onClick={find} disabled={!!busy || invalid.length > 0 || tooManyPages || (!!spec.trim() && !pageCount)}>
          {busy === 'find' ? 'Looking for tables…' : 'Find tables'}
        </Button>
        {busy === 'find' && <button type="button" onClick={() => request.current?.abort()} className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900">Cancel</button>}
      </div>}

      {error && <ErrorMessage>{error}</ErrorMessage>}

      {doc && found && <section aria-label="Tables found" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-sm text-zinc-600 dark:text-zinc-400">
            {found.tables.length ? `Found ${tableWord(found.tables.length)} on ${found.searched.length} ${found.searched.length === 1 ? 'page' : 'pages'}. ${chosen.length} selected.`
              : `No tables found on ${found.searched.length} ${found.searched.length === 1 ? 'page' : 'pages'}.`}
          </p>
          {found.tables.length > 1 && <div className="flex gap-3 text-sm">
            <button type="button" onClick={() => setSelected(new Set(found.tables.map(tableKey)))} className="text-rose-600 hover:underline dark:text-rose-400">Select all</button>
            <button type="button" onClick={() => setSelected(new Set())} className="text-zinc-500 hover:underline">Select none</button>
          </div>}
        </div>
        {found.noText.length > 0 && <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          <p>{noTextSentence(found)} Recognize the text with OCR, then look for tables in the searchable copy.</p>
          {handoff && <button type="button" onClick={() => handoff.send('ocr', file)} className="mt-1 font-medium underline">Open in OCR</button>}
        </div>}
        {!found.tables.length && found.noText.length < found.searched.length && <p className="text-sm text-zinc-500">
          {mode === 'lines' ? 'If the table has no lines between cells, choose Tables without lines and look again.' : 'If the table has ruled cells, choose Ruled tables and look again.'}
        </p>}
        {found.tables.length > 0 && <ol className="space-y-3">
          {found.tables.map((table) => <TablePreview key={tableKey(table)} doc={doc} table={table} checked={selected.has(tableKey(table))} onToggle={() => toggle(table)} />)}
        </ol>}

        {found.tables.length > 0 && <fieldset disabled={!!busy} className="space-y-4 disabled:opacity-60">
          <legend className="mb-2 text-sm font-medium">Save as</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {FORMATS.map((option) => <label key={option.value} className={choiceClass(format === option.value)}>
              <input type="radio" name="table-format" checked={format === option.value} onChange={() => setFormat(option.value)} className="sr-only" />
              <span className="block font-medium">{option.label}</span>
              <span className="block text-sm text-zinc-500">{option.hint}</span>
            </label>)}
          </div>
          <div className="space-y-2 text-sm">
            <label className="flex items-start gap-2"><input type="checkbox" checked={combine} onChange={(e) => setCombine(e.target.checked)} className="mt-0.5 accent-rose-600" />
              <span>Combine the selected tables into one<span className="block text-zinc-500">For a table that continues over several pages. A header row repeated on each page is kept once.</span></span></label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} className="accent-rose-600" />The first row holds column names</label>
            {format === 'xlsx' && <label className="flex items-center gap-2"><input type="checkbox" checked={detectTypes} onChange={(e) => setDetectTypes(e.target.checked)} className="accent-rose-600" />Store numbers and dates as values Excel can calculate with</label>}
            {format === 'csv' && <label className="flex items-center gap-2"><input type="checkbox" checked={bom} onChange={(e) => setBom(e.target.checked)} className="accent-rose-600" />Add a UTF-8 marker so Excel shows accented letters correctly</label>}
          </div>
          {tooManySheets && <p className="text-sm text-amber-700 dark:text-amber-400">A workbook can take up to {MAX_WORKBOOK_TABLES} tables. Select fewer, combine them, or save as CSV.</p>}
          {pdfPassword(file) && <p className="text-sm text-zinc-500">The tables are saved without a password.</p>}
        </fieldset>}
      </section>}

      {doc && found && found.tables.length > 0 && <div className="tool-actions space-y-2">
        {result.value && <ResultCard file={result.value} from="pdf-tables" onDismiss={result.clear}>
          {combine ? `${tableWord(chosen.length)} combined into one` : tableWord(chosen.length)}
        </ResultCard>}
        <Button onClick={exportTables} disabled={!!busy || !chosen.length || tooManySheets}>
          {busy === 'export' ? 'Saving…' : !chosen.length ? 'Select a table first' : `Save ${tableWord(chosen.length)} as ${format === 'xlsx' ? 'Excel' : 'CSV'}`}
        </Button>
      </div>}
    </div>
  )
}
