import { useState } from 'react'
import { readHiddenData, sanitizePdf } from '../lib/api'
import { pickFiles } from '../lib/files'
import { useReceive } from '../lib/handoff'
import { countLabel, DEFAULT_SANITIZE, SANITIZE_CATEGORIES, type SanitizeCategory, type SanitizeReport } from '../lib/hiddenData'
import { formatSize, type PDFDocumentProxy } from '../lib/pdf'
import { usePdfTask } from '../lib/usePdfTask'
import { useWindowDrop } from '../lib/windowDrop'
import { Dropzone } from './Dropzone'
import { PageThumbnail } from './PageThumbnail'
import { PdfToolPreview } from './PdfToolPreview'
import { Button, DropOverlay, ErrorMessage } from './ui'

const inspect = (file: File, _doc: PDFDocumentProxy, signal: AbortSignal) => readHiddenData(file, signal)

function ReportSummary({ report, chosen }: { report: SanitizeReport; chosen: readonly SanitizeCategory[] }) {
  const removed = SANITIZE_CATEGORIES.filter(({ id }) => report.before[id] > report.after[id])
  const remaining = SANITIZE_CATEGORIES.filter(({ id }) => report.after[id] > 0)
  return <div role="status" className="space-y-1 rounded-lg bg-zinc-100 px-3 py-2 text-sm text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
    <p>{removed.length ? `Removed ${removed.map(({ id }) => countLabel(id, report.before[id] - report.after[id])).join(', ')}.` : 'Nothing of the chosen kinds was found, so nothing was removed.'}</p>
    {remaining.length > 0 && <p className="text-zinc-500">Still in the copy: {remaining.map(({ id }) => `${countLabel(id, report.after[id])}${chosen.includes(id) ? ' that could not be removed' : ''}`).join(', ')}.</p>}
  </div>
}

export function SanitizeTool({ active = true }: { active?: boolean }) {
  const [chosen, setChosen] = useState<SanitizeCategory[]>(DEFAULT_SANITIZE)
  const [page, setPage] = useState(1)
  const [made, setMade] = useState<{ file: File; report: SanitizeReport | null } | null>(null)
  const task = usePdfTask(inspect, chosen.join())
  function take(files: File[]) {
    const [file] = pickFiles(files, 'pdf').wanted
    if (file) { setPage(1); setMade(null); void task.open(file) }
  }
  const dragging = useWindowDrop(take, active)
  useReceive('sanitize', take)
  function toggle(id: SanitizeCategory) {
    task.invalidate()
    setChosen((current) => current.includes(id) ? current.filter((item) => item !== id) : SANITIZE_CATEGORIES.map((c) => c.id).filter((item) => item === id || current.includes(item)))
  }

  const overlay = dragging && <DropOverlay label="Drop a PDF to remove its hidden data" />
  if (!task.file) return <>{overlay}<Dropzone title="Choose a PDF to clean up before sharing" onFiles={take} /></>
  const counts = task.data?.counts
  const report = made && task.result?.file === made.file ? made.report : null

  return (
    <div className="space-y-5">
      {overlay}
      <div className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
        {task.doc && <div className="shrink-0"><PageThumbnail doc={task.doc} pageNumber={1} width={40} /></div>}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{task.file.name}</p>
          <p className="text-sm text-zinc-500">{task.doc ? `${task.doc.numPages} ${task.doc.numPages === 1 ? 'page' : 'pages'} · ` : ''}{formatSize(task.file.size)}</p>
        </div>
        <button type="button" onClick={() => { setMade(null); task.clear() }} className="shrink-0 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">Choose another file</button>
      </div>
      {!task.doc && !task.error && <p role="status" className="text-sm text-zinc-500">Checking what the PDF contains…</p>}
      {task.error && <ErrorMessage>{task.error}</ErrorMessage>}

      {task.doc && counts && <>
        <fieldset disabled={task.busy} className="space-y-2 disabled:opacity-60">
          <legend className="mb-2 text-sm font-medium">Remove</legend>
          {SANITIZE_CATEGORIES.map((category) => <label key={category.id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-zinc-200 bg-white px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-900">
            <input type="checkbox" checked={chosen.includes(category.id)} onChange={() => toggle(category.id)} className="mt-1 accent-rose-600" />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium">{category.label}</span>
                <span className={`text-sm ${counts[category.id] ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-zinc-500'}`}>{counts[category.id] ? `${counts[category.id]} found` : 'None found'}</span>
              </span>
              <span className="block text-sm text-zinc-500">{category.hint}</span>
              {category.id === 'attachments' && task.data!.attachments.length > 0 && <span className="mt-1 block truncate text-sm text-zinc-600 dark:text-zinc-400">{task.data!.attachments.join(', ')}</span>}
            </span>
          </label>)}
        </fieldset>
        <p className="text-sm text-zinc-500">
          The copy is rewritten from scratch, which also drops earlier versions kept inside the file. Page content is not changed: to hide text or images on the pages, use Redact. Removing scripts can stop form fields from formatting or calculating, and existing digital signatures become invalid.
        </p>
        <Button disabled={task.busy || !chosen.length} onClick={() => void task.preview(async (file, signal) => {
          const output = await sanitizePdf(file, chosen, signal)
          setMade(output)
          return output.file
        })}>{task.busy ? 'Cleaning…' : chosen.length ? 'Preview clean copy' : 'Choose something to remove'}</Button>
        {task.busy && <button type="button" onClick={task.cancel} className="text-sm text-zinc-500">Cancel</button>}
        {task.cancelled && <p role="status" className="text-sm text-zinc-500">Cancelled.</p>}
        {task.result && report && <ReportSummary report={report} chosen={chosen} />}
        {task.result && <PdfToolPreview result={task.result} from="sanitize" page={page} onPage={setPage} onDismiss={task.dismiss} />}
      </>}
    </div>
  )
}
