import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'
import { saveFile } from '../../../lib/api'
import { bounds, filters, initial, paint, type Edits, type Layer } from './editorCanvas'
import { canvasFile, useDecoded } from './imageFiles'
const grid = 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3'
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
function NumberControl({
  label,
  n,
  min = 0,
  max = 100,
  step = 1,
  update,
}: {
  label: string
  n: number
  min?: number
  max?: number
  step?: number
  update: (v: number) => void
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        className={FIELD + ' block w-full'}
        min={min}
        max={max}
        step={step}
        value={Number(n.toFixed(3))}
        onChange={(e) => {
          const v = e.target.valueAsNumber
          if (Number.isFinite(v)) update(clamp(v, min, max))
        }}
      />
    </label>
  )
}
function newLayer(kind: Layer['kind']): Layer {
  return {
    id: crypto.randomUUID(),
    kind,
    label: kind,
    x: 50,
    y: 50,
    w: kind === 'Text' ? 55 : 30,
    h: kind === 'Text' ? 13 : 30,
    opacity: 100,
    color: kind === 'Text' ? '#ffffff' : '#d54b42',
    text: 'Text',
    size: kind === 'Text' ? 8 : 4,
    visible: true,
  }
}
export function PhotoEditor({ active }: { active: boolean }) {
  const [file, setFile] = useState<File | null>(null),
    source = useDecoded(file, active),
    image = source?.image
  const [edits, setEdits] = useState<Edits>(initial),
    [layers, setLayers] = useState<Layer[]>([]),
    [selected, setSelected] = useState('')
  const [mode, setMode] = useState<'Move' | 'Draw'>('Move'),
    [color, setColor] = useState('#d54b42'),
    [stroke, setStroke] = useState(4)
  const [draft, setDraft] = useState<Layer | null>(null),
    [error, setError] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null),
    fileEpoch = useRef(0)
  const drag = useRef<{ start: [number, number]; layer: Layer } | null>(null)
  const drawing = useRef<[number, number][] | null>(null)
  const selectedLayer = layers.find((l) => l.id === selected)
  const crop = image ? bounds(image, edits) : null
  useEffect(() => {
    if (!active || !image) return
    const frame = requestAnimationFrame(() => {
      try {
        if (canvas.current) paint(canvas.current, image, edits, draft ? [...layers, draft] : layers, 1200)
      } catch (err) {
        setError((err as Error).message)
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [active, image, edits, layers, draft])
  useEffect(
    () => () => {
      fileEpoch.current++
    },
    [],
  )
  function setEdit<K extends keyof Edits>(key: K, value: Edits[K]) {
    setEdits((e) => ({ ...e, [key]: value }))
  }
  function append(layer: Layer) {
    setLayers((items) => [...items, layer])
    setSelected(layer.id)
  }
  function patch(value: Partial<Layer>, id = selected) {
    setLayers((items) => items.map((l) => (l.id === id ? { ...l, ...value } : l)))
  }
  function reorder(id: string, by: number) {
    setLayers((old) => {
      const at = old.findIndex((l) => l.id === id),
        target = at + by
      if (at < 0 || target < 0 || target >= old.length) return old
      const next = old.slice()
      ;[next[at], next[target]] = [next[target], next[at]]
      return next
    })
  }
  function point(e: PointerEvent<HTMLCanvasElement>): [number, number] {
    const box = e.currentTarget.getBoundingClientRect()
    return [
      clamp(((e.clientX - box.left) * 100) / box.width, 0, 100),
      clamp(((e.clientY - box.top) * 100) / box.height, 0, 100),
    ]
  }
  function ink(points: [number, number][], id: string): Layer {
    let left = 100,
      right = 0,
      top = 100,
      bottom = 0
    for (const [x, y] of points) {
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    const w = Math.max(0.01, right - left),
      h = Math.max(0.01, bottom - top)
    return {
      ...newLayer('Drawing'),
      id,
      x: left + w / 2,
      y: top + h / 2,
      w,
      h,
      color,
      size: stroke,
      points: points.map(([x, y]) => [(x - left) / w, (y - top) / h]),
    }
  }
  function down(e: PointerEvent<HTMLCanvasElement>) {
    const p = point(e)
    e.currentTarget.setPointerCapture(e.pointerId)
    if (mode === 'Draw') {
      drawing.current = [p]
      setDraft(ink([p], crypto.randomUUID()))
      return
    }
    const hit = layers.findLast(
      (l) => l.visible && Math.abs(l.x - p[0]) <= l.w / 2 && Math.abs(l.y - p[1]) <= l.h / 2,
    )
    if (hit) {
      setSelected(hit.id)
      drag.current = { start: p, layer: hit }
    } else setSelected('')
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    const p = point(e)
    if (drawing.current) {
      drawing.current.push(p)
      if (draft) setDraft(ink(drawing.current, draft.id))
      return
    }
    const d = drag.current
    if (d)
      patch(
        { x: clamp(d.layer.x + p[0] - d.start[0], 0, 100), y: clamp(d.layer.y + p[1] - d.start[1], 0, 100) },
        d.layer.id,
      )
  }
  function end(e: PointerEvent<HTMLCanvasElement>) {
    if (drawing.current) {
      drawing.current.push(point(e))
      if (drawing.current.length > 1) append(ink(drawing.current, draft?.id ?? crypto.randomUUID()))
      drawing.current = null
      setDraft(null)
    }
    drag.current = null
  }
  async function addPhoto(f?: File) {
    if (!f || !crop) return
    const epoch = fileEpoch.current,
      url = URL.createObjectURL(f)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      if (epoch !== fileEpoch.current) return
      if (img.naturalWidth * img.naturalHeight > 24000000)
        throw new Error('Use an overlay photo of at most 24 megapixels.')
      const scale = Math.min((crop.width * 0.65) / img.naturalWidth, (crop.height * 0.65) / img.naturalHeight)
      append({
        ...newLayer('Photo'),
        label: f.name,
        image: img,
        w: (img.naturalWidth * scale * 100) / crop.width,
        h: (img.naturalHeight * scale * 100) / crop.height,
      })
    } catch (err) {
      if (epoch === fileEpoch.current) setError((err as Error).message)
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  async function download() {
    if (!image || !file) return
    try {
      const full = document.createElement('canvas')
      paint(full, image, edits, layers)
      saveFile(await canvasFile(full, file.name.replace(/\.[^.]+$/, '') + '-edited.png'))
    } catch (err) {
      setError((err as Error).message)
    }
  }
  return (
    <div className="space-y-4 text-sm">
      <label className="block">
        Base photo
        <input
          className={FIELD + ' block w-full'}
          type="file"
          accept="image/*,.heic,.heif"
          onChange={(e) => {
            fileEpoch.current++
            setFile(e.target.files?.[0] ?? null)
            setEdits(initial)
            setLayers([])
            setSelected('')
            setDraft(null)
            setError('')
            drag.current = null
            drawing.current = null
          }}
        />
      </label>
      {(source?.error || error) && <ErrorMessage>{source?.error || error}</ErrorMessage>}
      {image && crop && (
        <>
          <div className="flex justify-center rounded border bg-zinc-200 p-1 dark:bg-zinc-800">
            <canvas
              ref={canvas}
              aria-label="Layered photo preview"
              className="max-h-[55vh] max-w-full touch-none object-contain"
              style={{ cursor: mode === 'Draw' ? 'crosshair' : 'move' }}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={() => {
                setDraft(null)
                drawing.current = null
                drag.current = null
              }}
            />
          </div>
          <p>
            {crop.width} × {crop.height} px · {layers.length} overlay{' '}
            {layers.length === 1 ? 'layer' : 'layers'}
          </p>
          <details open>
            <summary className="cursor-pointer font-medium">Crop and adjustments</summary>
            <div className={grid + ' mt-2'}>
              <NumberControl
                label="Crop left (%)"
                max={99.9}
                step={0.1}
                n={edits.left}
                update={(v) => setEdits((e) => ({ ...e, left: v, width: Math.min(e.width, 100 - v) }))}
              />
              <NumberControl
                label="Crop top (%)"
                max={99.9}
                step={0.1}
                n={edits.top}
                update={(v) => setEdits((e) => ({ ...e, top: v, height: Math.min(e.height, 100 - v) }))}
              />
              <NumberControl
                label="Crop width (%)"
                min={0.1}
                max={100 - edits.left}
                step={0.1}
                n={edits.width}
                update={(v) => setEdit('width', v)}
              />
              <NumberControl
                label="Crop height (%)"
                min={0.1}
                max={100 - edits.top}
                step={0.1}
                n={edits.height}
                update={(v) => setEdit('height', v)}
              />
              {(['brightness', 'contrast', 'saturation'] as const).map((k) => (
                <label key={k}>
                  {k[0].toUpperCase() + k.slice(1)} · {edits[k]}%
                  <input
                    type="range"
                    aria-label={k}
                    className="block w-full"
                    min={0}
                    max={200}
                    value={edits[k]}
                    onChange={(e) => setEdit(k, +e.target.value)}
                  />
                </label>
              ))}
              <label>
                Film look
                <select
                  aria-label="Film look"
                  className={FIELD + ' block w-full'}
                  value={edits.look}
                  onChange={(e) => setEdit('look', e.target.value)}
                >
                  {Object.keys(filters).map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label>
                Base rotation
                <select
                  aria-label="Base rotation"
                  className={FIELD + ' block w-full'}
                  value={edits.turns}
                  onChange={(e) => setEdit('turns', +e.target.value)}
                >
                  {[0, 1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n * 90}° clockwise
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <Button className="mt-2" onClick={() => setEdits(initial)}>
              Reset base edits
            </Button>
          </details>
          <fieldset className="space-y-2">
            <legend className="font-medium">Overlay layers</legend>
            <div className="flex flex-wrap items-end gap-2">
              {(['Text', 'Rectangle', 'Ellipse', 'Arrow'] as const).map((kind) => (
                <Button
                  key={kind}
                  onClick={() => {
                    append(newLayer(kind))
                    setMode('Move')
                  }}
                >
                  Add {kind.toLowerCase()}
                </Button>
              ))}
              <label>
                Add photo layer
                <input
                  type="file"
                  accept="image/*"
                  className={FIELD + ' block'}
                  onChange={(e) => {
                    void addPhoto(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
              </label>
              <Button
                aria-pressed={mode === 'Draw'}
                onClick={() => setMode(mode === 'Draw' ? 'Move' : 'Draw')}
              >
                {mode === 'Draw' ? 'Finish drawing' : 'Draw freehand'}
              </Button>
            </div>
            {mode === 'Draw' && (
              <div className={grid}>
                <label>
                  Brush color
                  <input
                    type="color"
                    className={FIELD + ' block'}
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                  />
                </label>
                <NumberControl label="Brush width" min={1} max={60} n={stroke} update={setStroke} />
              </div>
            )}
            <ol className="space-y-1">
              {layers.map((l, i) => (
                <li key={l.id} className="flex flex-wrap items-center gap-2 rounded border px-2 py-1">
                  <Button aria-pressed={selected === l.id} onClick={() => setSelected(l.id)}>
                    {i + 1}. {l.label}
                  </Button>
                  <label>
                    <input
                      type="checkbox"
                      checked={l.visible}
                      onChange={(e) => patch({ visible: e.target.checked }, l.id)}
                    />{' '}
                    Visible
                  </label>
                  <Button disabled={i === layers.length - 1} onClick={() => reorder(l.id, 1)}>
                    Bring forward
                  </Button>
                  <Button disabled={i === 0} onClick={() => reorder(l.id, -1)}>
                    Send backward
                  </Button>
                  <Button
                    onClick={() => {
                      setLayers((arr) => arr.filter((item) => item.id !== l.id))
                      if (l.id === selected) setSelected('')
                    }}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ol>
          </fieldset>
          {selectedLayer && (
            <fieldset>
              <legend className="font-medium">Selected layer</legend>
              <div className={grid}>
                <label>
                  Layer name
                  <input
                    className={FIELD + ' block w-full'}
                    value={selectedLayer.label}
                    onChange={(e) => patch({ label: e.target.value })}
                  />
                </label>
                {selectedLayer.kind === 'Text' && (
                  <label>
                    Layer text
                    <textarea
                      aria-label="Layer text"
                      className={FIELD + ' block w-full'}
                      value={selectedLayer.text}
                      onChange={(e) => patch({ text: e.target.value })}
                    />
                  </label>
                )}
                {selectedLayer.kind !== 'Photo' && (
                  <label>
                    Layer color
                    <input
                      type="color"
                      className={FIELD + ' block'}
                      value={selectedLayer.color}
                      onChange={(e) => patch({ color: e.target.value })}
                    />
                  </label>
                )}
                {(['x', 'y', 'w', 'h', 'opacity'] as const).map((k, i) => (
                  <NumberControl
                    key={k}
                    label={
                      [
                        'Horizontal center (%)',
                        'Vertical center (%)',
                        'Layer width (%)',
                        'Layer height (%)',
                        'Opacity (%)',
                      ][i]
                    }
                    n={selectedLayer[k]}
                    min={k === 'w' || k === 'h' ? 0.1 : 0}
                    step={0.1}
                    update={(v) => patch({ [k]: v })}
                  />
                ))}
                {['Arrow', 'Drawing', 'Text'].includes(selectedLayer.kind) && (
                  <NumberControl
                    label={selectedLayer.kind === 'Text' ? 'Text size (%)' : 'Stroke width'}
                    min={0.1}
                    max={70}
                    step={0.1}
                    n={selectedLayer.size}
                    update={(v) => patch({ size: v })}
                  />
                )}
              </div>
            </fieldset>
          )}
          <Button onClick={() => void download()}>Download edited PNG</Button>
        </>
      )}
    </div>
  )
}
