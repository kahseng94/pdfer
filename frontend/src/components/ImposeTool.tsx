import { useMemo, useState } from 'react'
import { imposePdf } from '../lib/api'
import { pickFiles } from '../lib/files'
import { useReceive } from '../lib/handoff'
import {
  bookletSides, DEFAULT_IMPOSE, impositionCount, MAX_SPACING_MM, PAPERS, PER_SHEET, spacingProblem,
  type ImposeMode, type ImposePaper, type ImposeSettings, type PerSheet,
} from '../lib/imposition'
import { formatSize } from '../lib/pdf'
import { pagesIn, parseSpec } from '../lib/ranges'
import { usePdfTask } from '../lib/usePdfTask'
import { useWindowDrop } from '../lib/windowDrop'
import { Dropzone } from './Dropzone'
import { PageThumbnail } from './PageThumbnail'
import { PdfToolPreview } from './PdfToolPreview'
import { Button, DropOverlay, ErrorMessage, FIELD } from './ui'

const inspect = async () => null
const MODES: { value: ImposeMode; label: string; hint: string }[] = [
  { value: 'nup', label: 'Pages per sheet', hint: 'Print 2, 4 or more pages on each sheet to save paper' },
  { value: 'booklet', label: 'Booklet', hint: 'Print double-sided, fold the stack in half, and staple' },
]

function choiceClass(on: boolean) {
  return `cursor-pointer rounded-lg border px-3 py-2.5 has-focus-visible:outline-2 has-focus-visible:outline-rose-600 ${
    on ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/30' : 'border-zinc-200 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700'
  }`
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function ImposeTool({ active = true }: { active?: boolean }) {
  const [settings, setSettings] = useState<ImposeSettings>(DEFAULT_IMPOSE)
  const [page, setPage] = useState(1)
  const task = usePdfTask(inspect, JSON.stringify(settings))
  function change(next: Partial<ImposeSettings>) { task.invalidate(); setSettings((current) => ({ ...current, ...next })) }
  function take(files: File[]) {
    const [file] = pickFiles(files, 'pdf').wanted
    if (file) { setPage(1); void task.open(file) }
  }
  const dragging = useWindowDrop(take, active)
  useReceive('impose', take)

  const total = task.doc?.numPages ?? 0
  const { ranges, invalid } = useMemo(() => parseSpec(settings.pages, total), [settings.pages, total])
  const chosen = settings.pages.trim() ? ranges.reduce((count, [start, end]) => count + end - start + 1, 0) : total
  const counts = impositionCount(chosen, settings)
  const problem = spacingProblem(settings)
  const booklet = settings.mode === 'booklet'
  const blocked = task.busy || !!problem || invalid.length > 0 || chosen === 0

  const overlay = dragging && <DropOverlay label="Drop a PDF to lay out for printing" />
  if (!task.file) return <>{overlay}<Dropzone title="Choose a PDF to print several pages per sheet or as a booklet" onFiles={take} /></>

  const firstSides = booklet ? bookletSides(chosen + counts.blanks, settings.rtl).slice(0, 2) : []
  const label = (n: number) => n > chosen ? 'a blank page' : `page ${n}`

  return (
    <div className="space-y-5">
      {overlay}
      <div className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
        {task.doc && <div className="shrink-0"><PageThumbnail doc={task.doc} pageNumber={1} width={40} /></div>}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{task.file.name}</p>
          <p className="text-sm text-zinc-500">{task.doc ? `${plural(total, 'page')} · ` : ''}{formatSize(task.file.size)}</p>
        </div>
        <button type="button" onClick={task.clear} className="shrink-0 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">Choose another file</button>
      </div>
      {!task.doc && !task.error && <p role="status" className="text-sm text-zinc-500">Opening PDF…</p>}
      {task.error && <ErrorMessage>{task.error}</ErrorMessage>}

      {task.doc && <>
        <fieldset disabled={task.busy} className="space-y-4 disabled:opacity-60">
          <legend className="sr-only">Print layout</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {MODES.map((option) => <label key={option.value} className={choiceClass(settings.mode === option.value)}>
              <input type="radio" name="impose-mode" checked={settings.mode === option.value} onChange={() => change({ mode: option.value })} className="sr-only" />
              <span className="block font-medium">{option.label}</span>
              <span className="block text-sm text-zinc-500">{option.hint}</span>
            </label>)}
          </div>

          {!booklet && <>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Pages on each sheet</legend>
              <div className="flex flex-wrap gap-2">
                {PER_SHEET.map((count) => <label key={count} className={`${choiceClass(settings.perSheet === count)} min-w-12 text-center font-medium tabular-nums`}>
                  <input type="radio" name="impose-per-sheet" checked={settings.perSheet === count} onChange={() => change({ perSheet: count as PerSheet })} className="sr-only" />{count}
                </label>)}
              </div>
            </fieldset>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">Order
                <select value={settings.order} onChange={(e) => change({ order: e.target.value as ImposeSettings['order'] })} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`}>
                  <option value="across">Across, then down</option>
                  <option value="down">Down, then across</option>
                </select>
              </label>
              <label className="text-sm font-medium">Sheet orientation
                <select value={settings.orientation} onChange={(e) => change({ orientation: e.target.value as ImposeSettings['orientation'] })} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`}>
                  <option value="auto">Automatic (largest pages)</option>
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.rtl} onChange={(e) => change({ rtl: e.target.checked })} className="accent-rose-600" />Start each row on the right, for right-to-left languages</label>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={settings.repeat} onChange={(e) => change({ repeat: e.target.checked })} className="mt-0.5 accent-rose-600" />
              <span>Fill each sheet with copies of one page<span className="block text-zinc-500">For cards, labels and handouts to cut apart.</span></span></label>
          </>}

          {booklet && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">Binding
              <select value={settings.rtl ? 'right' : 'left'} onChange={(e) => change({ rtl: e.target.value === 'right' })} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`}>
                <option value="left">Left edge (most languages)</option>
                <option value="right">Right edge (right-to-left languages)</option>
              </select>
            </label>
            <label className="text-sm font-medium">Your printer flips pages on the
              <select value={settings.longEdge ? 'long' : 'short'} onChange={(e) => change({ longEdge: e.target.value === 'long' })} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`}>
                <option value="short">Short edge (recommended)</option>
                <option value="long">Long edge</option>
              </select>
            </label>
          </div>}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-sm font-medium sm:col-span-3">Paper
              <select value={settings.paper} onChange={(e) => change({ paper: e.target.value as ImposePaper })} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`}>
                {PAPERS.map((paper) => <option key={paper.value} value={paper.value}>{paper.label}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">Margin (mm)
              <input type="number" min={0} max={MAX_SPACING_MM} step={1} value={Number.isNaN(settings.margin) ? '' : settings.margin} onChange={(e) => change({ margin: e.target.valueAsNumber })} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`} />
            </label>
            <label className="text-sm font-medium">{booklet ? 'Gap at the fold (mm)' : 'Gap between pages (mm)'}
              <input type="number" min={0} max={MAX_SPACING_MM} step={1} value={Number.isNaN(settings.gap) ? '' : settings.gap} onChange={(e) => change({ gap: e.target.valueAsNumber })} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`} />
            </label>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={settings.borders} onChange={(e) => change({ borders: e.target.checked })} className="accent-rose-600" />Border around each page</label>
          </div>

          <div>
            <label htmlFor="impose-pages" className="text-sm font-medium">Pages</label>
            <input id="impose-pages" value={settings.pages} onChange={(e) => change({ pages: e.target.value })} placeholder={`All ${total} pages`} autoComplete="off" spellCheck={false}
              aria-invalid={invalid.length > 0} aria-describedby="impose-pages-hint"
              className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/30 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100" />
            <p id="impose-pages-hint" className="mt-1 text-sm text-zinc-500">
              {invalid.length > 0 ? <span className="text-amber-700 dark:text-amber-400">Not valid for this {total}-page file: {invalid.join(', ')}</span>
                : 'Leave empty for every page, or enter pages in the order to print, like 1-4, 9.'}
            </p>
          </div>
        </fieldset>

        {chosen > 0 && !invalid.length && <div role="status" className="rounded-lg bg-zinc-100 px-3 py-2 text-sm text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
          {booklet ? <>
            <p>{plural(chosen, 'page')}{counts.blanks ? ` and ${plural(counts.blanks, 'blank page')} at the end` : ''} make {plural(counts.sheets, 'sheet')} of paper, printed on both sides ({plural(counts.sides, 'side')} in the PDF).</p>
            <p className="mt-1 text-zinc-500">The first sheet holds {firstSides.map(([left, right]) => `${label(left)} and ${label(right)}`).join(' on the front, and ')} on the back.</p>
            <p className="mt-1 text-zinc-500">Print double-sided, flipping on the {settings.longEdge ? 'long' : 'short'} edge, then fold the whole stack in half.</p>
          </> : <p>{plural(settings.repeat ? chosen * settings.perSheet : chosen, 'page')} on {plural(counts.sheets, 'sheet')}, {settings.perSheet} per sheet.</p>}
          {!!settings.pages.trim() && pagesIn(ranges).size < chosen && <p className="mt-1 text-zinc-500">Pages entered more than once are printed each time.</p>}
        </div>}
        <p className="text-sm text-zinc-500">Pages keep their text and drawings. Comments and filled form fields are printed into the page; links don’t carry over.</p>
        {problem && <ErrorMessage>{problem}</ErrorMessage>}
        <Button disabled={blocked} onClick={() => void task.preview((file, signal) => imposePdf(file, settings, signal))}>
          {task.busy ? 'Building preview…' : booklet ? 'Preview booklet' : 'Preview sheets'}
        </Button>
        {task.busy && <button type="button" onClick={task.cancel} className="text-sm text-zinc-500">Cancel preview</button>}
        {task.cancelled && <p role="status" className="text-sm text-zinc-500">Preview cancelled.</p>}
        {task.result && <PdfToolPreview result={task.result} from="impose" page={page} onPage={setPage} onDismiss={task.dismiss} />}
      </>}
    </div>
  )
}
