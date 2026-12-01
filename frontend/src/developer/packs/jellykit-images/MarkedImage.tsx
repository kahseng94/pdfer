import { RenderedImage } from './RenderedImage'
import { useMemo, useRef, useState, type PointerEvent } from 'react'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'
import { useImageRun, useSourcePreview } from './imageState'

type Kind = 'Rectangle' | 'Arrow' | 'Text' | 'Highlight'
type Point = { x: number; y: number }
type Mark = Point & {
  id: string
  x2: number
  y2: number
  kind: Kind
  color: string
  width: number
  text: string
}
type Tool = 'image-redact' | 'image-pixelate' | 'screenshot-studio'
const frames = ['Plain', 'Browser', 'macOS', 'Windows', 'Phone', 'Laptop']
const coordinate = (n: number) => Math.round(Math.min(100, Math.max(0, n)) * 1000) / 1000

function point(event: PointerEvent<SVGSVGElement>): Point {
  const box = event.currentTarget.getBoundingClientRect()
  return {
    x: coordinate((100 * (event.clientX - box.left)) / box.width),
    y: coordinate((100 * (event.clientY - box.top)) / box.height),
  }
}
function NumberInput({
  label,
  value,
  onChange,
  max,
  min = 0,
}: {
  label: string
  value: number
  onChange: (n: number) => void
  max: number
  min?: number
}) {
  return (
    <label className="text-sm">
      {label}
      <input
        type="number"
        aria-label={label}
        min={min}
        max={max}
        step="any"
        value={value}
        onChange={(e) => {
          if (Number.isFinite(e.target.valueAsNumber))
            onChange(Math.max(min, Math.min(max, e.target.valueAsNumber)))
        }}
        className={FIELD + ' block w-full'}
      />
    </label>
  )
}
function Shape({ mark, selected }: { mark: Mark; selected: boolean }) {
  const box = {
    x: Math.min(mark.x, mark.x2),
    y: Math.min(mark.y, mark.y2),
    width: Math.abs(mark.x2 - mark.x),
    height: Math.abs(mark.y2 - mark.y),
  }
  if (mark.kind === 'Text')
    return (
      <text
        x={mark.x}
        y={mark.y}
        dominantBaseline="hanging"
        fontSize="5"
        fill={mark.color}
        stroke="white"
        strokeWidth=".2"
        paintOrder="stroke"
      >
        {mark.text}
      </text>
    )
  if (mark.kind === 'Arrow')
    return (
      <line
        x1={mark.x}
        y1={mark.y}
        x2={mark.x2}
        y2={mark.y2}
        stroke={mark.color}
        strokeWidth={selected ? 3 : 2}
        vectorEffect="non-scaling-stroke"
        markerEnd="url(#pdfer-mark-arrow)"
      />
    )
  return (
    <rect
      {...box}
      fill={mark.color}
      fillOpacity={mark.kind === 'Highlight' ? 0.35 : 0.12}
      stroke={mark.color}
      strokeWidth={selected ? 3 : 2}
      strokeDasharray={selected ? '6 3' : undefined}
      vectorEffect="non-scaling-stroke"
    />
  )
}

export function MarkedImage({ tool, active }: { tool: Tool; active: boolean }) {
  const studio = tool === 'screenshot-studio'
  const [file, setFile] = useState<File | null>(null)
  const files = useMemo(() => (file ? [file] : []), [file])
  const { source, error: sourceError } = useSourcePreview(file, active)
  const [marks, setMarks] = useState<Mark[]>([])
  const [selected, setSelected] = useState('')
  const [draft, setDraft] = useState<Mark | null>(null)
  const dragging = useRef<number | null>(null)
  const [kind, setKind] = useState<Kind>('Rectangle')
  const [color, setColor] = useState(studio ? '#dc374b' : '#000000')
  const [weight, setWeight] = useState(3)
  const [text, setText] = useState('Note')
  const [mode, setMode] = useState('Solid')
  const [strength, setStrength] = useState(12)
  const [frame, setFrame] = useState('Browser')
  const [title, setTitle] = useState('Preview')
  const [back, setBack] = useState('#d9e8e2')
  const [padding, setPadding] = useState(32)
  const [shadow, setShadow] = useState(12)
  const current = marks.find((m) => m.id === selected)
  const regions = marks.map((m) => [
    Math.min(m.x, m.x2),
    Math.min(m.y, m.y2),
    Math.abs(m.x2 - m.x),
    Math.abs(m.y2 - m.y),
  ])
  const values: Record<string, string> = studio
    ? {
        frame,
        title,
        background: back,
        padding: String(padding),
        shadow: String(shadow),
        annotations: JSON.stringify(marks),
      }
    : { regions: JSON.stringify(regions), mode, ink: color, strength: String(strength) }
  const task = useImageRun(active, tool, values, files)
  function make(start: Point, end: Point): Mark {
    return {
      ...start,
      id: crypto.randomUUID(),
      kind: studio ? kind : 'Rectangle',
      x2: end.x,
      y2: end.y,
      color,
      width: weight,
      text,
    }
  }
  function append(mark: Mark) {
    setMarks((previous) => [...previous, mark])
    setSelected(mark.id)
  }
  function patch(value: Partial<Mark>) {
    setMarks((previous) => previous.map((item) => (item.id === selected ? { ...item, ...value } : item)))
  }
  function down(e: PointerEvent<SVGSVGElement>) {
    if (!e.isPrimary || e.button !== 0 || marks.length >= (studio ? 100 : 200)) return
    const p = point(e)
    dragging.current = e.pointerId
    e.currentTarget.setPointerCapture(e.pointerId)
    setDraft(make(p, p))
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    if (!draft || dragging.current !== e.pointerId) return
    const p = point(e)
    setDraft({ ...draft, x2: p.x, y2: p.y })
  }
  function up(e: PointerEvent<SVGSVGElement>) {
    if (!draft || dragging.current !== e.pointerId) return
    const p = point(e)
    dragging.current = null
    setDraft(null)
    if (
      draft.kind === 'Text' ||
      (Math.abs(draft.x - p.x) > 0.01 && Math.abs(draft.y - p.y) > 0.01) ||
      (draft.kind === 'Arrow' && Math.hypot(draft.x - p.x, draft.y - p.y) > 0.1)
    )
      append({ ...draft, x2: p.x, y2: p.y })
  }
  const name = studio ? 'annotation' : 'region'
  return (
    <div className="space-y-4">
      <label className="block text-sm">
        Source image
        <input
          type="file"
          aria-label="Source image"
          accept="image/*,.heic,.heif,.tif,.tiff"
          className={FIELD + ' mt-1 block w-full'}
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null)
            setMarks([])
            setSelected('')
            setDraft(null)
            dragging.current = null
          }}
        />
      </label>
      {sourceError && <ErrorMessage>{sourceError}</ErrorMessage>}
      {file && !source && !sourceError && <p role="status">Preparing image preview…</p>}
      {source && (
        <>
          {studio && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm">
                Annotation type
                <select
                  className={FIELD + ' block w-full'}
                  aria-label="Annotation type"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as Kind)}
                >
                  {['Rectangle', 'Arrow', 'Highlight', 'Text'].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                Mark color
                <input
                  aria-label="Mark color"
                  type="color"
                  className={FIELD + ' block w-full'}
                  value={color}
                  onChange={(e) => {
                    setColor(e.target.value)
                    if (current) patch({ color: e.target.value })
                  }}
                />
              </label>
              <NumberInput
                label="Line width (px)"
                min={1}
                max={100}
                value={weight}
                onChange={(n) => {
                  setWeight(n)
                  if (current) patch({ width: n })
                }}
              />
              {(kind === 'Text' || current?.kind === 'Text') && (
                <label className="text-sm">
                  Annotation text
                  <input
                    className={FIELD + ' block'}
                    aria-label="Annotation text"
                    value={current?.kind === 'Text' ? current.text : text}
                    onChange={(e) => {
                      setText(e.target.value)
                      if (current?.kind === 'Text') patch({ text: e.target.value })
                    }}
                  />
                </label>
              )}
            </div>
          )}
          <p className="text-sm">
            {studio && kind === 'Text'
              ? 'Click the image to place text.'
              : 'Drag over the image to add a ' + name + '.'}{' '}
            The controls below also set its position.
          </p>
          <div
            className="relative mx-auto max-w-full select-none"
            style={{ width: 'min(100%, 760px, ' + (55 * source.width) / source.height + 'vh)' }}
          >
            <img
              src={source.url}
              alt="Source for marked image"
              draggable={false}
              className="block h-auto w-full"
            />
            <svg
              role="img"
              aria-label="Mark image area"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={() => {
                dragging.current = null
                setDraft(null)
              }}
            >
              <defs>
                <marker
                  id="pdfer-mark-arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="3"
                  markerHeight="3"
                  orient="auto"
                >
                  <path d="M0,0 L10,5 L0,10 Z" fill="context-stroke" />
                </marker>
              </defs>
              {marks.map((m) => (
                <Shape key={m.id} mark={m} selected={m.id === selected} />
              ))}
              {draft && <Shape mark={draft} selected />}
            </svg>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <button
              type="button"
              className="ui-button"
              disabled={marks.length >= (studio ? 100 : 200)}
              onClick={() => append(make({ x: 25, y: 25 }, { x: 75, y: 75 }))}
            >
              Add {name} with controls
            </button>
            {marks.length > 0 && (
              <label>
                Selected {name}
                <select
                  aria-label={'Selected ' + name}
                  className={FIELD + ' ml-2'}
                  value={selected}
                  onChange={(e) => setSelected(e.target.value)}
                >
                  {marks.map((m, i) => (
                    <option value={m.id} key={m.id}>
                      {studio ? m.kind : 'Region'} {i + 1}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {current && (
              <button
                type="button"
                onClick={() => {
                  const left = marks.filter((m) => m.id !== current.id)
                  setMarks(left)
                  setSelected(left.at(-1)?.id ?? '')
                }}
              >
                Remove selected
              </button>
            )}
          </div>
          {current && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(['x', 'y', 'x2', 'y2'] as const).map((k, i) => (
                <NumberInput
                  key={k}
                  label={['Start X (%)', 'Start Y (%)', 'End X (%)', 'End Y (%)'][i]}
                  min={0}
                  max={100}
                  value={current[k]}
                  onChange={(n) => patch({ [k]: n })}
                />
              ))}
            </div>
          )}
          {studio ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                Frame
                <select
                  aria-label="Frame"
                  className={FIELD + ' block'}
                  value={frame}
                  onChange={(e) => setFrame(e.target.value)}
                >
                  {frames.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </label>
              {['Browser', 'macOS', 'Windows'].includes(frame) && (
                <label>
                  Window title
                  <input
                    aria-label="Window title"
                    className={FIELD + ' block w-full'}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
              )}
              <label>
                Backdrop
                <input
                  aria-label="Backdrop"
                  type="color"
                  className={FIELD + ' block'}
                  value={back}
                  onChange={(e) => setBack(e.target.value)}
                />
              </label>
              <NumberInput label="Padding (px)" value={padding} max={1500} onChange={setPadding} />
              <NumberInput label="Shadow blur (px)" value={shadow} max={150} onChange={setShadow} />
            </div>
          ) : (
            <div className="flex flex-wrap gap-3">
              {tool === 'image-redact' && (
                <label>
                  Treatment
                  <select
                    aria-label="Treatment"
                    className={FIELD + ' block'}
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    <option>Solid</option>
                    <option>Blur</option>
                  </select>
                </label>
              )}
              {tool === 'image-redact' && mode === 'Solid' ? (
                <label>
                  Cover color
                  <input
                    type="color"
                    aria-label="Cover color"
                    className={FIELD + ' block'}
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                  />
                </label>
              ) : (
                <NumberInput
                  label={tool === 'image-pixelate' ? 'Block size (px)' : 'Blur radius (px)'}
                  min={1}
                  max={150}
                  value={strength}
                  onChange={setStrength}
                />
              )}
            </div>
          )}
          <Button
            disabled={
              task.busy || (!studio && (!marks.length || regions.some((r) => r[2] === 0 || r[3] === 0)))
            }
            onClick={() => void task.run()}
          >
            {task.busy ? 'Rendering…' : studio ? 'Render screenshot' : 'Apply regions'}
          </Button>
          {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
          {task.output?.file && <RenderedImage file={task.output.file} />}
        </>
      )}
    </div>
  )
}
export const RedactImage = ({ active }: { active: boolean }) => (
  <MarkedImage tool="image-redact" active={active} />
)
export const PixelateRegions = ({ active }: { active: boolean }) => (
  <MarkedImage tool="image-pixelate" active={active} />
)
export const ScreenshotStudio = ({ active }: { active: boolean }) => (
  <MarkedImage tool="screenshot-studio" active={active} />
)
