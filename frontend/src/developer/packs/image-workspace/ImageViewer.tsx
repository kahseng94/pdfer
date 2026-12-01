import { useRef, useState, type KeyboardEvent } from 'react'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'
import { useDecoded } from './imageFiles'

export function ImageViewer({ active }: { active: boolean }) {
  const [files, setFiles] = useState<File[]>([]),
    [index, setIndex] = useState(0)
  const [zoom, setZoom] = useState(1),
    [pan, setPan] = useState({ x: 0, y: 0 })
  const view = useRef<HTMLDivElement>(null),
    drag = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null)
  const file = files[index] ?? null,
    source = useDecoded(file, active)
  function reset() {
    setPan({ x: 0, y: 0 })
    setZoom(1)
  }
  function step(offset: number) {
    if (!files.length) return
    setIndex((i) => (i + offset + files.length) % files.length)
    reset()
  }
  function magnify(value: number) {
    setZoom((v) => Math.max(0.1, Math.min(12, v * value)))
  }
  function keyboard(e: KeyboardEvent<HTMLDivElement>) {
    if (!active) return
    if (e.key === 'ArrowRight') step(1)
    else if (e.key === 'ArrowLeft') step(-1)
    else if (e.key === '+' || e.key === '=') magnify(1.25)
    else if (e.key === '-') magnify(0.8)
    else if (e.key === '0' || e.key === 'Home') reset()
    else return
    e.preventDefault()
  }
  return (
    <div className="space-y-3 text-sm">
      <label className="block">
        Open images
        <input
          type="file"
          multiple
          accept="image/*,.heic,.heif"
          className={FIELD + ' block w-full'}
          onChange={(e) => {
            setFiles(Array.from(e.target.files ?? []))
            setIndex(0)
            reset()
            view.current?.focus()
          }}
        />
      </label>
      <div
        ref={view}
        tabIndex={0}
        role="region"
        aria-label="Image viewer; left and right to navigate, plus and minus to zoom, zero to fit"
        onKeyDown={keyboard}
        className="relative flex h-[min(60vh,32rem)] touch-none items-center justify-center overflow-hidden rounded border bg-zinc-200 dark:bg-zinc-800"
        onPointerDown={(e) => {
          view.current?.focus()
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, originX: pan.x, originY: pan.y }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (d) setPan({ x: d.originX + e.clientX - d.x, y: d.originY + e.clientY - d.y })
        }}
        onPointerUp={() => {
          drag.current = null
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
        onDoubleClick={reset}
      >
        {source?.image && (
          <img
            alt={file?.name}
            draggable={false}
            src={source.image.src}
            className="h-full w-full select-none object-contain"
            style={{ transform: 'translate(' + pan.x + 'px,' + pan.y + 'px) scale(' + zoom + ')' }}
          />
        )}
        {file && !source && <p role="status">Loading image…</p>}
      </div>
      {source?.error && <ErrorMessage>{source.error}</ErrorMessage>}
      {file && (
        <>
          <p aria-live="polite">
            {index + 1} / {files.length} · {file.name}
            {source?.image && ' · ' + source.image.naturalWidth + ' × ' + source.image.naturalHeight + ' px'}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={files.length < 2} onClick={() => step(-1)}>
              Previous image
            </Button>
            <Button disabled={files.length < 2} onClick={() => step(1)}>
              Next image
            </Button>
            <Button onClick={() => magnify(0.8)}>Zoom out</Button>
            <span>{Math.round(zoom * 100)}%</span>
            <Button onClick={() => magnify(1.25)}>Zoom in</Button>
            <Button onClick={reset}>Fit image</Button>
          </div>
          <p>Drag to pan. With the viewer focused, use ← and → to browse, + and − to zoom, or 0 to fit.</p>
        </>
      )}
    </div>
  )
}
