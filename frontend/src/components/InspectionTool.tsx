import { useEffect, useRef, useState, type ReactNode } from 'react'
import { extractEmbeddedImages, inspectDocument, saveFile } from '../lib/api'
import { pickFiles } from '../lib/files'
import { useReceive } from '../lib/handoff'
import type { PdfInspection } from '../lib/inspection'
import { formatSize, type PDFDocumentProxy } from '../lib/pdf'
import { usePdfTask } from '../lib/usePdfTask'
import { useWindowDrop } from '../lib/windowDrop'
import { Dropzone } from './Dropzone'
import { Button, DropOverlay, ErrorMessage } from './ui'

const read = (file: File, _doc: PDFDocumentProxy, signal: AbortSignal) => inspectDocument(file, signal)

function DataTable({ title, headings, rows }: { title: string; headings: string[]; rows: ReactNode[][] }) {
  const [page, setPage] = useState(0)
  const size = 25
  const last = Math.max(0, Math.ceil(rows.length / size) - 1)
  const current = Math.min(page, last)
  return <section className="space-y-2">
    <h2 className="font-medium">{title}</h2>
    {rows.length === 0 ? <p className="text-sm text-zinc-500">None found.</p> : <div className="overflow-x-auto">
      <table aria-label={title} className="w-full text-left text-sm">
        <thead><tr>{headings.map((label) => <th key={label} scope="col" className="border-b p-2 font-medium">{label}</th>)}</tr></thead>
        <tbody>{rows.slice(current * size, (current + 1) * size).map((row, i) => <tr key={current * size + i}>{row.map((cell, j) => <td key={j} className="border-b border-zinc-200 p-2 break-words dark:border-zinc-800">{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>}
    {last > 0 && <div className="flex items-center justify-between text-sm">
      <button disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
      <span>{current * size + 1}–{Math.min(rows.length, (current + 1) * size)} of {rows.length}</span>
      <button disabled={current === last} onClick={() => setPage(current + 1)}>Next</button>
    </div>}
  </section>
}

function InspectionReport({ data }: { data: PdfInspection }) {
  return <>
    <DataTable title="PDF version and structure" headings={['Property', 'Value']} rows={[
      ['PDF header version', data.headerVersion], ['Catalog version override', data.catalogVersion ?? 'None'],
      ['Encryption', data.encrypted ? `Encrypted · ${data.encryptionBits} bits` : 'Unencrypted'],
      ['Marked as tagged PDF', data.tagged ? 'Yes' : 'No'], ['Structure tree', data.structureTree ? 'Present' : 'Absent'],
      ['Fast web view (linearized)', data.linearized ? 'Yes' : 'No'],
    ]} />
    <DataTable title="File size breakdown" headings={['Content', 'Stored bytes', 'Share of file']}
      rows={Object.entries(data.sizes).map(([label, size]) => [label, size.toLocaleString(), `${(100 * size / Math.max(1, data.fileSize)).toFixed(1)}%`])} />
    <details><summary className="cursor-pointer text-sm">Page content sizes</summary>
      <p className="my-2 text-sm text-zinc-500">Page resources include images, fonts and nested drawings. Shared resources appear on each referring page and count once in the file total. Inline images contribute to their containing stream.</p>
      <DataTable title="Page streams" headings={['Page', 'Drawing bytes', 'Bytes with resources']} rows={data.pages.map((row) => [row.page, row.bytes.toLocaleString(), row.withResources.toLocaleString()])} />
    </details>
    <DataTable title="Attachments" headings={['Filename', 'Location', 'Type', 'Size']} rows={(data.attachments ?? []).map((item) => [item.name, item.page ? `Page ${item.page}` : 'Document', item.mimeType ?? 'Unspecified', item.size === null ? 'Unknown' : formatSize(item.size)])} />
    <DataTable title="Page dimensions and original boxes" headings={['Page', 'Paper', 'Physical dimensions (pt)', 'Orientation', 'Rotation', 'User unit', 'Page boxes (source coordinates)']} rows={(data.dimensions ?? []).map((p) => [p.page, p.paper, `${p.width.toFixed(2)} × ${p.height.toFixed(2)}`, p.orientation, `${p.rotation}°`, p.unit, <div key={p.page}>{Object.entries(p.boxes).map(([key, box]) => <div key={key}>{key} [{box.join(', ')}]{p.boxDefaults?.[key] && ` (defaults to ${p.boxDefaults[key]})`}</div>)}</div>])} />
    <DataTable title="Fonts" headings={['Font', 'Type', 'Embedding', 'First page']} rows={data.fonts.map((font) => [
      font.name, font.type, font.embedded ? 'Embedded' : 'Supplied by viewer', font.page,
    ])} />
    <DataTable title="Image color spaces" headings={['Color space', 'Images']} rows={Object.entries(data.colors)} />
    {data.declaredColors.length > 0 && <p className="text-sm">Declared color spaces · {data.declaredColors.join(', ')}</p>}
    <DataTable title="Annotation types" headings={['Type', 'Annotations']} rows={Object.entries(data.annotations)} />
  </>
}

export function InspectionTool({ tool, active }: { tool: 'inspect' | 'embedded-images'; active: boolean }) {
  const task = usePdfTask(read, '')
  const exporting = useRef<AbortController | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  useEffect(() => () => exporting.current?.abort(), [])
  function reset() {
    exporting.current?.abort()
    exporting.current = null
    setSaving(false)
    setSaveError('')
    task.clear()
  }
  function take(files: File[]) {
    const [file] = pickFiles(files, 'pdf').wanted
    if (file) { reset(); void task.open(file) }
  }
  const dragging = useWindowDrop(take, active)
  useReceive(tool, take)
  async function download(id: string) {
    if (!task.file || exporting.current) return
    const controller = new AbortController()
    exporting.current = controller
    setSaveError('')
    setSaving(true)
    try {
      const output = await extractEmbeddedImages(task.file, id, controller.signal)
      if (!controller.signal.aborted) saveFile(output)
    } catch (err) {
      if (!controller.signal.aborted) setSaveError((err as Error).message)
    } finally {
      if (exporting.current === controller) { exporting.current = null; setSaving(false) }
    }
  }
  const overlay = dragging && <DropOverlay label="Drop a PDF" />
  if (!task.file) return <>{overlay}<Dropzone title={tool === 'inspect' ? 'Choose a PDF to inspect' : 'Choose a PDF to extract its images'} onFiles={take} /></>
  return <div className="space-y-5">
    {overlay}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><p className="break-all font-medium">{task.file.name}</p><p className="text-sm text-zinc-500">{formatSize(task.file.size)}{task.data && ` · ${task.data.pages.length} pages`}</p></div>
      <button type="button" onClick={reset} className="text-sm text-rose-600">Choose another file</button>
    </div>
    {!task.data && !task.error && <p role="status">Reading PDF resources…</p>}
    {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
    {task.data && (tool === 'inspect' ? <InspectionReport data={task.data} /> : <>
      <DataTable title="Embedded images" headings={['First page', 'Pixels', 'Color space', 'Image file']} rows={task.data.images.map((image, i) => [
        image.page, `${image.width} × ${image.height}`, image.color,
        <button key={image.id} type="button" disabled={saving} className="text-rose-600" aria-label={`Save image ${i + 1}`} onClick={() => void download(image.id)}>Save image</button>,
      ])} />
      {task.data.images.length > 0 && <Button disabled={saving} onClick={() => void download('')}>{saving ? 'Extracting…' : 'Download all images as ZIP'}</Button>}
      {saveError && <ErrorMessage>{saveError}</ErrorMessage>}
    </>)}
  </div>
}
