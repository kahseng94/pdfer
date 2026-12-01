import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { runCatalog } from '../developer/types'
import { saveFile } from '../lib/api'
import { pickFiles } from '../lib/files'
import { useReceive } from '../lib/handoff'
import { decodeText } from '../lib/markdown'
import { displayHtml, MAX_HTML_BYTES, prepareHtml } from '../lib/printHtml'
import { useWindowDrop } from '../lib/windowDrop'
import { Dropzone } from './Dropzone'
import { Button, DropOverlay, ErrorMessage, FIELD } from './ui'

export function HtmlPrintTool({ active, literal = false }: { active: boolean; literal?: boolean }) {
  const [source, setSource] = useState('')
  const [name, setName] = useState(literal ? 'Document.txt' : 'Document.html')
  const [paper, setPaper] = useState('A4')
  const [size, setSize] = useState('11')
  const [saving, setSaving] = useState(false)
  const downloading = useRef<AbortController | null>(null)
  const [prepared, setPrepared] = useState<ReturnType<typeof prepareHtml> | null>(null)
  const [error, setError] = useState('')
  const [printing, setPrinting] = useState(false)
  const preview = useRef<HTMLDivElement>(null)
  const generation = useRef(0)
  if (printing && !active) setPrinting(false)
  function update(text: string) {
    generation.current++
    downloading.current?.abort(); setSaving(false)
    setSource(text); setPrepared(null); setPrinting(false); setError('')
  }
  async function open(file: File) {
    const key = ++generation.current
    setError('')
    if (file.size > MAX_HTML_BYTES) { setError('Choose a file of 5 MiB or smaller.'); return }
    try {
      const { text } = decodeText(await file.arrayBuffer())
      if (key !== generation.current) return
      update(text); setName(file.name)
    } catch (err) { if (key === generation.current) setError((err as Error).message) }
  }
  function take(files: File[]) { const [file] = pickFiles(files, literal ? 'text' : 'html').wanted; if (file) void open(file) }
  const dragging = useWindowDrop(take, active)
  useReceive('html-pdf', take)
  useEffect(() => () => { generation.current++; downloading.current?.abort() }, [])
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
  function previewSource() {
    if (!literal) return source
    const wrapper = document.createElement('div')
    for (const [index, section] of source.split('\f').entries()) {
      const pre = document.createElement('pre')
      pre.dir = 'auto'
      pre.style.cssText = `font: ${size}pt/1.45 monospace; white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; ${index ? 'break-before: page;' : ''}`
      pre.textContent = section
      wrapper.append(pre)
    }
    return `<style>@page {size: ${paper}; margin: 42pt}</style>${wrapper.outerHTML}`
  }
  async function downloadText() {
    downloading.current?.abort()
    const controller = new AbortController()
    downloading.current = controller; setSaving(true); setError('')
    try {
      const output = await runCatalog('text-to-pdf', { paper, size }, [new File([source], name, { type: 'text/plain' })], controller.signal)
      if (!controller.signal.aborted && output.file) saveFile(output.file)
    } catch (reason) { if (!controller.signal.aborted) setError((reason as Error).message) }
    finally { if (downloading.current === controller) { downloading.current = null; setSaving(false) } }
  }
  return <div className="space-y-4">
    {dragging && <DropOverlay label={literal ? "Drop a text file" : "Drop HTML to print"} />}
    <Dropzone compact kind={literal ? 'text' : 'html'} title={literal ? 'Choose a TXT file' : 'Choose an HTML file'} onFiles={take} />
    <label className="block text-sm font-medium">{literal ? 'Plain text' : 'HTML source'}<textarea aria-label={literal ? 'Plain text' : 'HTML source'} value={source} maxLength={MAX_HTML_BYTES} spellCheck={false} onChange={(e) => update(e.target.value)}
      placeholder={literal ? 'Paste plain text here' : 'Paste HTML here'} className={`${FIELD} mt-1 block min-h-40 w-full p-3 font-mono text-sm`} /></label>
    {literal ? <fieldset disabled={saving || printing} className="flex flex-wrap items-center gap-3 text-sm">
      <label>Page size <select aria-label="Page size" className={FIELD} value={paper} onChange={(e) => { setPaper(e.target.value); setPrepared(null) }}>{['A4', 'Letter', 'Legal'].map((value) => <option key={value}>{value}</option>)}</select></label>
      <label>Font size <select aria-label="Font size" className={FIELD} value={size} onChange={(e) => { setSize(e.target.value); setPrepared(null) }}>{['9', '11', '14', '18'].map((value) => <option key={value}>{value}</option>)}</select></label>
      <Button disabled={!source.trim() || saving} onClick={() => void downloadText()}>{saving ? 'Building PDF…' : 'Download PDF'}</Button>
    </fieldset> : <p className="text-sm text-zinc-500">Prints formatted text, tables and embedded images. Scripts and externally hosted resources are excluded.</p>}
    <Button disabled={!source.trim()} onClick={() => {
      try { setPrepared(prepareHtml(previewSource(), name)); setError('') }
      catch (err) { setPrepared(null); setError((err as Error).message) }
    }}>Preview document</Button>
    {error && <ErrorMessage>{error}</ErrorMessage>}
    {prepared && <>
      <div ref={preview} role="region" aria-label={literal ? "Printable text preview" : "Printable HTML preview"} onClick={(e) => e.preventDefault()} onAuxClick={(e) => e.preventDefault()} className="max-h-[65vh] overflow-auto rounded-lg bg-white p-5" />
      <Button disabled={printing} onClick={() => setPrinting(true)}>Print or save as PDF</Button>
    </>}
  </div>
}
