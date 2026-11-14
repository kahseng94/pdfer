import { useRef, useState } from 'react'
import { editAttachments, extractAttachments, readAttachments, saveFile } from '../lib/api'
import { pickFiles } from '../lib/files'
import { useReceive } from '../lib/handoff'
import { addedProblem, MAX_DESCRIPTION, type Attachment, type NewAttachment } from '../lib/hiddenData'
import { formatSize, type PDFDocumentProxy } from '../lib/pdf'
import { usePdfTask } from '../lib/usePdfTask'
import { useWindowDrop } from '../lib/windowDrop'
import { Dropzone } from './Dropzone'
import { PdfToolPreview } from './PdfToolPreview'
import { Button, DropOverlay, ErrorMessage, FIELD } from './ui'

const inspect = (file: File, _doc: PDFDocumentProxy, signal: AbortSignal) => readAttachments(file, signal)

function when(iso: string | null) {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString()
}

export function AttachmentsTool({ active = true }: { active?: boolean }) {
  const [remove, setRemove] = useState<string[]>([])
  const [added, setAdded] = useState<NewAttachment[]>([])
  const [page, setPage] = useState(1)
  const [saving, setSaving] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const task = usePdfTask(inspect, JSON.stringify([remove, added.map((item) => [item.id, item.description])]))

  function reset() { setRemove([]); setAdded([]); setPage(1); setSaveError(null) }
  function take(files: File[]) {
    const [file] = pickFiles(files, 'pdf').wanted
    if (file) { reset(); void task.open(file) }
  }
  const dragging = useWindowDrop(take, active)
  useReceive('attachments', take)

  function toggleRemove(id: string) {
    task.invalidate()
    setRemove((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }
  function addFiles(files: FileList | null) {
    if (!files?.length) return
    task.invalidate()
    setAdded((current) => [...current, ...[...files].map((file) => ({ id: crypto.randomUUID(), file, description: '' }))])
  }
  async function download(ids: string[], label: string) {
    if (!task.file || saving) return
    setSaving(label); setSaveError(null)
    try { saveFile(await extractAttachments(task.file, ids)) }
    catch (reason) { setSaveError((reason as Error).message) }
    finally { setSaving(null) }
  }

  const overlay = dragging && <DropOverlay label="Drop a PDF to see its attachments" />
  if (!task.file) return <>{overlay}<Dropzone title="Choose a PDF to see, add or remove its attachments" onFiles={take} /></>
  const list: Attachment[] = task.data?.attachments ?? []
  const problem = addedProblem(added)
  const changed = remove.length > 0 || added.length > 0

  return (
    <div className="space-y-5">
      {overlay}
      <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="min-w-0">
          <p className="truncate font-medium">{task.file.name}</p>
          <p className="text-sm text-zinc-500">{formatSize(task.file.size)}{task.data && ` · ${list.length} ${list.length === 1 ? 'attachment' : 'attachments'}`}</p>
        </div>
        <button type="button" onClick={() => { reset(); task.clear() }} className="shrink-0 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">Choose another file</button>
      </div>
      {!task.doc && !task.error && <p role="status" className="text-sm text-zinc-500">Reading attachments…</p>}
      {task.error && <ErrorMessage>{task.error}</ErrorMessage>}

      {task.doc && task.data && <>
        <section aria-label="Attachments in this PDF" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">In this PDF</h2>
            {list.filter((item) => item.readable).length > 1 && <button type="button" disabled={!!saving} onClick={() => void download([], 'all')} className="text-sm text-rose-600 hover:underline disabled:opacity-50 dark:text-rose-400">{saving === 'all' ? 'Saving…' : 'Download all as ZIP'}</button>}
          </div>
          {!list.length && <p className="rounded-lg border border-dashed border-zinc-300 p-4 text-sm text-zinc-500 dark:border-zinc-700">This PDF has no attached files.</p>}
          <ul className="space-y-2">
            {list.map((item) => {
              const removing = remove.includes(item.id)
              const details = [item.size !== null ? formatSize(item.size) : null, item.page ? `in a comment on page ${item.page}` : 'attached to the document', when(item.modified ?? item.created)].filter(Boolean).join(' · ')
              return <li key={item.id} className={`flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2.5 ${removing ? 'border-red-300 bg-red-50/60 dark:border-red-900 dark:bg-red-950/20' : 'border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900'}`}>
                <div className="min-w-0 flex-1">
                  <p className={`truncate font-medium ${removing ? 'line-through' : ''}`}>{item.name}</p>
                  <p className="text-sm text-zinc-500">{details}</p>
                  {item.description && <p className="text-sm text-zinc-600 dark:text-zinc-400">{item.description}</p>}
                  {!item.readable && <p className="text-sm text-amber-700 dark:text-amber-400">Points to a file outside the PDF, so it can’t be saved.</p>}
                </div>
                {item.readable && <button type="button" disabled={!!saving} onClick={() => void download([item.id], item.id)} aria-label={`Download ${item.name}`} className="rounded-md border border-zinc-300 px-2.5 py-1 text-sm font-medium hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800">{saving === item.id ? 'Saving…' : 'Download'}</button>}
                <button type="button" disabled={task.busy} onClick={() => toggleRemove(item.id)} aria-pressed={removing} aria-label={`${removing ? 'Keep' : 'Remove'} ${item.name}`} className="rounded-md px-2.5 py-1 text-sm text-rose-600 hover:underline dark:text-rose-400">{removing ? 'Keep' : 'Remove'}</button>
              </li>
            })}
          </ul>
          {list.length > 0 && <p className="text-sm text-zinc-500">Attachments can be any kind of file, including programs. Only open the ones you trust.</p>}
          {saveError && <ErrorMessage>{saveError}</ErrorMessage>}
        </section>

        <section aria-label="Files to attach" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">Add files</h2>
            <button type="button" disabled={task.busy} onClick={() => input.current?.click()} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700">Choose files to attach</button>
            <input ref={input} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
          </div>
          {added.length > 0 && <ul className="space-y-2">
            {added.map((item) => <li key={item.id} className="space-y-2 rounded-lg border border-zinc-200 bg-white px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex items-center gap-3">
                <p className="min-w-0 flex-1 truncate font-medium">{item.file.name} <span className="font-normal text-zinc-500">· {formatSize(item.file.size)}</span></p>
                <button type="button" onClick={() => { task.invalidate(); setAdded(added.filter((other) => other.id !== item.id)) }} aria-label={`Don’t attach ${item.file.name}`} className="text-sm text-zinc-500 hover:underline">Remove</button>
              </div>
              <input aria-label={`Description for ${item.file.name}`} placeholder="Description (optional)" maxLength={MAX_DESCRIPTION} value={item.description}
                onChange={(e) => { task.invalidate(); setAdded(added.map((other) => other.id === item.id ? { ...other, description: e.target.value } : other)) }} className={`${FIELD} w-full px-3 py-2`} />
            </li>)}
          </ul>}
          <p className="text-sm text-zinc-500">New files are attached to the document, where PDF readers list them in their attachments panel.</p>
        </section>

        {problem && <ErrorMessage>{problem}</ErrorMessage>}
        <Button disabled={task.busy || !changed || !!problem} onClick={() => void task.preview((file, signal) => editAttachments(file, remove, added, signal))}>
          {task.busy ? 'Building preview…' : changed ? 'Preview PDF with these changes' : 'Add or remove a file first'}
        </Button>
        {task.busy && <button type="button" onClick={task.cancel} className="text-sm text-zinc-500">Cancel preview</button>}
        {task.cancelled && <p role="status" className="text-sm text-zinc-500">Preview cancelled.</p>}
        {task.result && <PdfToolPreview result={task.result} from="attachments" page={page} onPage={setPage} onDismiss={task.dismiss} />}
      </>}
    </div>
  )
}
