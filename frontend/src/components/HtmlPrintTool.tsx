import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { pickFiles } from '../lib/files'
import { useReceive } from '../lib/handoff'
import { decodeText } from '../lib/markdown'
import { displayHtml, MAX_HTML_BYTES, prepareHtml } from '../lib/printHtml'
import { useWindowDrop } from '../lib/windowDrop'
import { Dropzone } from './Dropzone'
import { Button, DropOverlay, ErrorMessage, FIELD } from './ui'

export function HtmlPrintTool({ active }: { active: boolean }) {
  const [source, setSource] = useState('')
  const [name, setName] = useState('Document.html')
  const [prepared, setPrepared] = useState<ReturnType<typeof prepareHtml> | null>(null)
  const [error, setError] = useState('')
  const [printing, setPrinting] = useState(false)
  const preview = useRef<HTMLDivElement>(null)
  const generation = useRef(0)
  if (printing && !active) setPrinting(false)
  function update(text: string) {
    generation.current++
    setSource(text); setPrepared(null); setPrinting(false); setError('')
  }
  async function open(file: File) {
    const key = ++generation.current
    setError('')
    if (file.size > MAX_HTML_BYTES) { setError('Choose an HTML file of 5 MiB or smaller.'); return }
    try {
      const { text } = decodeText(await file.arrayBuffer())
      if (key !== generation.current) return
      update(text); setName(file.name)
    } catch (err) { if (key === generation.current) setError((err as Error).message) }
  }
  function take(files: File[]) { const [file] = pickFiles(files, 'html').wanted; if (file) void open(file) }
  const dragging = useWindowDrop(take, active)
  useReceive('html-pdf', take)
  useEffect(() => () => { generation.current++ }, [])
  useLayoutEffect(() => { if (prepared && preview.current) displayHtml(preview.current, prepared) }, [prepared])
  useEffect(() => {
    if (!printing || !prepared || !active) return
    const host = document.createElement('div')
    host.className = 'html-print-copy'
    const root = displayHtml(host, prepared)
    document.body.append(host)
    const title = document.title
    const pageStyle = document.createElement('style')
    pageStyle.media = 'print'
    pageStyle.textContent = prepared.pageCss
    document.head.append(pageStyle)
    document.title = prepared.title
    document.documentElement.classList.add('printing-html')
    let cancelled = false
    const done = () => setPrinting(false)
    window.addEventListener('afterprint', done)
    async function print() {
      await Promise.all(Array.from(root.querySelectorAll('img'), (image) => image.decode()))
      await document.fonts.ready
      if (!cancelled) window.print()
    }
    void print().catch(() => { if (!cancelled) { setError('Could not print this HTML. Check the embedded images and try again.'); done() } })
    return () => {
      cancelled = true
      window.removeEventListener('afterprint', done)
      document.documentElement.classList.remove('printing-html')
      document.title = title
      pageStyle.remove()
      host.remove()
    }
  }, [printing, prepared, active])
  return <div className="space-y-4">
    {dragging && <DropOverlay label="Drop HTML to print" />}
    <Dropzone compact kind="html" title="Choose an HTML file" onFiles={take} />
    <label className="block text-sm font-medium">HTML source<textarea aria-label="HTML source" value={source} maxLength={MAX_HTML_BYTES} spellCheck={false} onChange={(e) => update(e.target.value)}
      placeholder="Paste HTML here" className={`${FIELD} mt-1 block min-h-40 w-full p-3 font-mono text-sm`} /></label>
    <p className="text-sm text-zinc-500">Prints formatted text, tables and embedded images. Scripts and externally hosted resources are excluded.</p>
    <Button disabled={!source.trim()} onClick={() => {
      try { setPrepared(prepareHtml(source, name)); setError('') }
      catch (err) { setPrepared(null); setError((err as Error).message) }
    }}>Preview document</Button>
    {error && <ErrorMessage>{error}</ErrorMessage>}
    {prepared && <>
      <div ref={preview} role="region" aria-label="Printable HTML preview" onClick={(e) => e.preventDefault()} onAuxClick={(e) => e.preventDefault()} className="max-h-[65vh] overflow-auto rounded-lg bg-white p-5" />
      <Button disabled={printing} onClick={() => setPrinting(true)}>Print or save as PDF</Button>
    </>}
  </div>
}
