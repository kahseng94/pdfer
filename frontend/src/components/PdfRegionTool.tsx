import { useEffect, useRef, useState } from 'react'
import { addPdfMarkup, saveFile } from '../lib/api'
import type { Redaction } from '../lib/documentTools'
import { pickFiles } from '../lib/files'
import { useReceive } from '../lib/handoff'
import { captureRegion, readPageSizes, type PdfMark } from '../lib/pdfRegions'
import { usePdfTask } from '../lib/usePdfTask'
import { useWindowDrop } from '../lib/windowDrop'
import { Dropzone } from './Dropzone'
import { PdfToolPreview } from './PdfToolPreview'
import { RedactionPage } from './RedactionPage'
import { Button, DropOverlay, ErrorMessage, FIELD } from './ui'

export function PdfRegionTool({ active, capture = false }: { active: boolean; capture?: boolean }) {
  const [page, setPage] = useState(1)
  const [dpi, setDpi] = useState(150)
  const [kind, setKind] = useState<PdfMark['kind']>('Underline')
  const [message, setMessage] = useState('')
  const [marks, setMarks] = useState<PdfMark[]>([])
  const [output, setOutput] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [rect, setRect] = useState({ x: 12, y: 12, width: 24, height: 12 })
  const pending = useRef<AbortController | null>(null)
  const task = usePdfTask(readPageSizes, JSON.stringify(marks))
  useEffect(() => () => pending.current?.abort(), [])
  function reset() {
    pending.current?.abort(); pending.current = null; setSaving(false)
    task.clear(); setMarks([]); setOutput(null); setPage(1); setError('')
  }
  function take(files: File[]) {
    const [file] = pickFiles(files, 'pdf').wanted
    if (file) { reset(); void task.open(file) }
  }
  const dragging = useWindowDrop(take, active)
  useReceive('edit', take)
  const overlay = dragging && <DropOverlay label="Drop a PDF" />
  if (!task.file) return <>{overlay}<Dropzone title={capture ? 'Choose a PDF to capture a region' : 'Choose a PDF to annotate'} onFiles={take} /></>
  const sizes = task.data?.sizes ?? []
  const size = sizes[page - 1]
  async function add(area: Redaction) {
    if (!size || !task.file || !task.doc || saving || task.busy) return
    setError('')
    if (![area.x, area.y, area.width, area.height].every(Number.isFinite) || area.x < 0 || area.y < 0 || area.width < 1 || area.height < 1 || area.x + area.width > size.width + 0.001 || area.y + area.height > size.height + 0.001) { setError('Choose a rectangle inside this page.'); return }
    if (capture) {
      const controller = new AbortController()
      pending.current?.abort(); pending.current = controller; setSaving(true); setOutput(null)
      try {
        const file = await captureRegion(task.doc, task.file.name, area, dpi, controller.signal)
        if (!controller.signal.aborted) { setOutput(file); saveFile(file) }
      } catch (reason) { if (!controller.signal.aborted) setError((reason as Error).message) }
      finally { if (pending.current === controller) { pending.current = null; setSaving(false) } }
      return
    }
    if (kind === 'Comment' && !message.trim()) { setError('Enter a comment before placing it.'); return }
    if (marks.length >= 2000) { setError('Apply these 2000 annotations before adding more.'); return }
    task.invalidate(); setMarks([...marks, { ...area, kind, message }])
  }
  return <section className="space-y-4">{overlay}
    <div className="flex justify-between gap-4"><strong className="break-all">{task.file.name}</strong><button type="button" className="text-sm text-rose-600" onClick={reset}>Choose another file</button></div>
    {(task.error || error) && <ErrorMessage>{task.error || error}</ErrorMessage>}
    {!size && !task.error && <p role="status">Reading PDF pages…</p>}
    {task.doc && size && <><fieldset disabled={saving || task.busy} className="space-y-3">
      <div className="flex flex-wrap gap-4 text-sm"><label>Page <select aria-label="Region page" className={FIELD} value={page} onChange={(e) => setPage(Number(e.target.value))}>{sizes.map((_, index) => <option key={index}>{index + 1}</option>)}</select></label>
      {capture ? <label>PNG resolution (DPI) <input className={FIELD} type="number" min={1} max={65535} value={Number.isFinite(dpi) ? dpi : ''} onChange={(e) => setDpi(e.target.valueAsNumber)} /></label> :
        <label>Annotation <select aria-label="Annotation" className={FIELD} value={kind} onChange={(e) => setKind(e.target.value as PdfMark['kind'])}><option>Underline</option><option>Comment</option></select></label>}</div>
      {!capture && kind === 'Comment' && <label className="block text-sm">Comment text<input className={`${FIELD} block w-full px-3 py-2`} maxLength={4000} value={message} onChange={(e) => setMessage(e.target.value)} /></label>}
      <p className="text-sm text-zinc-500">{capture ? 'Drag a rectangle to save that part of the page as a PNG.' : kind === 'Underline' ? 'Drag around the text to underline its lower edge.' : 'Drag a rectangle where the comment icon should appear.'}</p>
      <RedactionPage doc={task.doc} page={page} size={size} areas={marks.filter((m) => m.page === page)} disabled={saving || task.busy} onAdd={(area) => void add(area)} regionLabel={capture ? 'Capture region' : 'Annotation region'} />
      <details><summary className="text-sm cursor-pointer">Enter rectangle coordinates</summary><div className="flex flex-wrap items-end gap-2 py-2">{(['x', 'y', 'width', 'height'] as const).map((key) => <label key={key} className="text-xs">{key} (pt)<input className={`${FIELD} block w-20`} type="number" value={Number.isFinite(rect[key]) ? rect[key] : ''} onChange={(e) => setRect({ ...rect, [key]: e.target.valueAsNumber })} /></label>)}<button type="button" className="text-sm text-rose-600" onClick={() => void add({ ...rect, id: crypto.randomUUID(), page })}>{capture ? 'Save PNG region' : 'Place annotation'}</button></div></details>
      {marks.length > 0 && <ol className="max-h-48 overflow-y-auto space-y-1 text-sm">{marks.map((m, i) => <li key={m.id} className="flex gap-3"><button type="button" onClick={() => setPage(m.page)}>Page {m.page} · {m.kind} {m.message}</button><button className="text-rose-600" aria-label={`Remove annotation ${i + 1}`} onClick={() => { task.invalidate(); setMarks(marks.filter((item) => item !== m)) }}>Remove</button></li>)}</ol>}
    </fieldset>
    {capture ? <>{saving && <p role="status">Rendering PNG…</p>}{output && <Button onClick={() => saveFile(output)}>Download PNG again</Button>}</> :
      <Button disabled={task.busy || !marks.length} onClick={() => void task.preview((file, signal) => addPdfMarkup(file, marks, signal))}>Build annotated PDF</Button>}
    {task.result && <PdfToolPreview result={task.result} from="edit" page={page} onPage={setPage} onDismiss={task.dismiss} />}
    </>}
  </section>
}
