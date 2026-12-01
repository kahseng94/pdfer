import { useCallback, useEffect, useRef, useState } from 'react'
import { pickFiles } from '../lib/files'
import { useReceive } from '../lib/handoff'
import type { PDFDocumentProxy } from '../lib/pdf'
import { usePageCanvas } from '../lib/usePageCanvas'
import { usePdfTask } from '../lib/usePdfTask'
import { useWindowDrop } from '../lib/windowDrop'
import { Dropzone } from './Dropzone'
import { Button, DropOverlay, ErrorMessage } from './ui'

const opened = async () => true

function Slide({ doc, page }: { doc: PDFDocumentProxy; page: number }) {
  const area = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [error, setError] = useState('')
  const { canvas, ready, error: renderError } = usePageCanvas(doc, page, width)
  useEffect(() => {
    const element = area.current
    if (!element) return
    let observer: ResizeObserver | undefined
    let cancelled = false
    doc.getPage(page).then((source) => {
      if (cancelled) return
      const size = source.getViewport({ scale: 1 })
      const fit = () => setWidth(Math.min(element.clientWidth, element.clientHeight * size.width / size.height))
      observer = new ResizeObserver(fit)
      observer.observe(element)
      fit()
    }).catch((reason: Error) => { if (!cancelled) setError(reason.message) })
    return () => { cancelled = true; observer?.disconnect() }
  }, [doc, page])
  return <div ref={area} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
    {error || renderError ? <ErrorMessage>{error || renderError}</ErrorMessage>
      : <canvas aria-label={`Slide ${page}`} role="img" ref={canvas} style={{ width, height: 'auto' }} className={ready ? 'bg-white' : 'invisible'} />}
  </div>
}

export function PresentationTool({ active }: { active: boolean }) {
  const task = usePdfTask(opened, '')
  const [page, setPage] = useState(1)
  const [presenting, setPresenting] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const startButton = useRef<HTMLButtonElement>(null)
  const entering = useRef<Promise<void> | undefined>(undefined)
  const total = task.doc?.numPages ?? 0
  const finish = useCallback(() => {
    setPresenting(false)
    if (startButton.current?.getClientRects().length) startButton.current.focus()
  }, [])
  const exit = useCallback(async () => {
    const element = stage.current
    // End can be pressed while the OS is still entering native fullscreen.
    await entering.current
    if (element && document.fullscreenElement === element) {
      try { await document.exitFullscreen() }
      catch { if (document.fullscreenElement === element) return }
    }
    finish()
  }, [finish])
  useEffect(() => {
    if (!presenting) return
    if (!active) {
      const frame = requestAnimationFrame(exit)
      return () => cancelAnimationFrame(frame)
    }
    function keys(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      switch (event.key) {
        case ' ':
          if (event.target instanceof HTMLButtonElement) return
          setPage((n) => Math.min(total, n + 1)); break
        case 'ArrowRight': case 'ArrowDown': case 'PageDown': setPage((n) => Math.min(total, n + 1)); break
        case 'ArrowLeft': case 'ArrowUp': case 'PageUp': setPage((n) => Math.max(1, n - 1)); break
        case 'Home': setPage(1); break
        case 'End': setPage(total); break
        case 'Escape': void exit(); break
        default: return
      }
      event.preventDefault()
    }
    function fullscreenChanged() { if (!document.fullscreenElement) finish() }
    window.addEventListener('keydown', keys)
    document.addEventListener('fullscreenchange', fullscreenChanged)
    return () => { window.removeEventListener('keydown', keys); document.removeEventListener('fullscreenchange', fullscreenChanged) }
  }, [presenting, active, total, exit, finish])
  function take(files: File[]) {
    const [file] = pickFiles(files, 'pdf').wanted
    if (file) { if (presenting) void exit(); setPage(1); void task.open(file) }
  }
  const dragging = useWindowDrop(take, active)
  useReceive('present', take)
  const overlay = dragging && <DropOverlay label="Drop a PDF to present" />
  if (!task.file) return <>{overlay}<Dropzone title="Choose a PDF to present" onFiles={take} /></>
  return <div className="space-y-4">
    {overlay}
    <div className="flex items-center justify-between gap-2"><span className="break-all">{task.file.name}</span><button className="text-sm text-rose-600" onClick={() => { task.clear(); setPage(1) }}>Choose another file</button></div>
    {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
    {!task.doc && !task.error && <p role="status">Opening PDF…</p>}
    {task.doc && <>
      <button ref={startButton} className="rounded-lg bg-rose-700 px-4 py-2 font-medium text-white" onClick={() => {
        const element = stage.current
        if (!element) return
        setPresenting(true)
        element.focus()
        // The window-sized presentation also works when native fullscreen is unavailable.
        entering.current = element.requestFullscreen?.().catch(() => {})
      }}>Start presentation</button>
      <div ref={stage} tabIndex={-1} role="region" aria-label="PDF slides" className={`flex flex-col bg-zinc-950 text-white ${presenting ? 'fixed inset-0 z-50 h-full w-full' : 'h-[55vh] rounded-lg'}`}>
        {active && <Slide key={page} doc={task.doc} page={page} />}
        <div className="flex flex-wrap items-center justify-center gap-4 p-2 text-sm">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="disabled:opacity-40">Previous slide</button>
          <span aria-live="polite">{page} / {total}</span>
          <button disabled={page >= total} onClick={() => setPage(page + 1)} className="disabled:opacity-40">Next slide</button>
          {presenting && <Button onClick={exit}>End presentation</Button>}
        </div>
      </div>
    </>}
  </div>
}
