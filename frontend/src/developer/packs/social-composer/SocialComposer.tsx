import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'
import { saveFile } from '../../../lib/api'
import { defaults, drawSocial, exportCanvas, formats, type Art } from './artwork'

const inputClass = FIELD + ' mt-1 block w-full'
const grid = 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3'
function Select({
  label,
  value,
  options,
  change,
}: {
  label: string
  value: string
  options: string[]
  change: (value: string) => void
}) {
  return (
    <label>
      {label}
      <select
        aria-label={label}
        className={inputClass}
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        {options.map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
    </label>
  )
}
function Slider({
  label,
  value,
  min = 0,
  max = 100,
  change,
}: {
  label: string
  value: number
  min?: number
  max?: number
  change: (value: number) => void
}) {
  return (
    <label>
      {label} · {value}%
      <input
        type="range"
        aria-label={label}
        className="block w-full"
        min={min}
        max={max}
        value={value}
        onChange={(e) => change(+e.target.value)}
      />
    </label>
  )
}
export function SocialComposer({ initial, active }: { initial: string; active: boolean }) {
  const [key, setKey] = useState(initial),
    [art, setArt] = useState<Art>({ ...defaults, round: initial === 'avatar' })
  const [file, setFile] = useState<File | null>(null)
  const [photo, setPhoto] = useState<{ file: File; image: HTMLImageElement } | null>(null)
  const [fileError, setFileError] = useState(''),
    [error, setError] = useState('')
  const [guides, setGuides] = useState(true),
    [move, setMove] = useState('Photo')
  const [encoding, setEncoding] = useState<'png' | 'jpeg'>('png')
  const [author, setAuthor] = useState(''),
    [domain, setDomain] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const cardImage = useRef<HTMLCanvasElement>(null)
  const cardLabel =
    key === 'og'
      ? 'Open Graph link preview'
      : key === 'linkedin'
        ? 'LinkedIn article preview'
        : key === 'xpost'
          ? 'X feed preview'
          : ''
  const drag = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null)
  const format = formats[key],
    image = photo?.file === file ? photo?.image : undefined
  function change<K extends keyof Art>(k: K, value: Art[K]) {
    setArt((current) => ({ ...current, [k]: value }))
  }
  useEffect(() => {
    if (!file) return
    let keep = true
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.src = url
    void img
      .decode()
      .then(() => {
        if (keep) setPhoto({ file, image: img })
      })
      .catch(() => {
        if (keep) setFileError('This image could not be decoded. Choose another photo.')
      })
    return () => {
      keep = false
      URL.revokeObjectURL(url)
    }
  }, [file])
  useEffect(() => {
    if (!active) return
    const frame = requestAnimationFrame(() => {
      try {
        if (!canvas.current) return
        drawSocial(canvas.current, format, art, image)
        if (cardImage.current) {
          const thumbnail = cardImage.current
          thumbnail.width = Math.min(720, format.width)
          thumbnail.height = Math.round((thumbnail.width * format.height) / format.width)
          thumbnail.getContext('2d')?.drawImage(canvas.current, 0, 0, thumbnail.width, thumbnail.height)
        }
      } catch (err) {
        setError((err as Error).message)
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [active, format, art, image])
  function start(e: PointerEvent<HTMLCanvasElement>) {
    if (move === 'Photo' && !image) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = {
      x: e.clientX,
      y: e.clientY,
      startX: move === 'Photo' ? art.photoX : art.textX,
      startY: move === 'Photo' ? art.photoY : art.textY,
    }
  }
  function point(e: PointerEvent<HTMLCanvasElement>) {
    const origin = drag.current
    if (!origin) return
    const rect = e.currentTarget.getBoundingClientRect()
    const low = move === 'Photo' ? -50 : 0,
      high = move === 'Photo' ? 150 : 100
    const x = Math.round(
      Math.max(low, Math.min(high, origin.startX + ((e.clientX - origin.x) * 100) / rect.width)),
    )
    const y = Math.round(
      Math.max(low, Math.min(high, origin.startY + ((e.clientY - origin.y) * 100) / rect.height)),
    )
    setArt((current) => ({
      ...current,
      ...(move === 'Photo' ? { photoX: x, photoY: y } : { textX: x, textY: y }),
    }))
  }
  async function download() {
    if (!canvas.current) return
    try {
      drawSocial(canvas.current, format, art, image)
      const blob = await exportCanvas(canvas.current, encoding)
      saveFile(
        new File(
          [blob],
          key + '-' + format.width + 'x' + format.height + (encoding === 'jpeg' ? '.jpg' : '.png'),
          { type: blob.type },
        ),
      )
    } catch (err) {
      setError((err as Error).message)
    }
  }
  return (
    <div className="space-y-4 text-sm">
      <div className={grid}>
        <label>
          Platform size
          <select
            aria-label="Platform size"
            className={inputClass}
            value={key}
            onChange={(e) => {
              setKey(e.target.value)
              change('round', e.target.value === 'avatar')
            }}
          >
            {Object.entries(formats).map(([id, f]) => (
              <option key={id} value={id}>
                {f.label} · {f.width} × {f.height}
              </option>
            ))}
          </select>
        </label>
        <label>
          Photo
          <input
            className={inputClass}
            type="file"
            accept="image/*"
            onChange={(e) => {
              setFileError('')
              setFile(e.target.files?.[0] ?? null)
            }}
          />
        </label>
        {file && (
          <Button
            className="self-end"
            onClick={() => {
              setFile(null)
              setFileError('')
            }}
          >
            Remove photo
          </Button>
        )}
      </div>
      <div
        aria-label={format.label + ' preview'}
        className="relative mx-auto overflow-hidden rounded border border-zinc-400 bg-zinc-200"
        style={{
          aspectRatio: format.width + ' / ' + format.height,
          maxWidth: 'min(100%, ' + (480 * format.width) / format.height + 'px)',
        }}
      >
        <canvas
          ref={canvas}
          aria-label="Composition canvas"
          className="block h-full w-full touch-none"
          onPointerDown={start}
          onPointerMove={point}
          onPointerUp={() => {
            drag.current = null
          }}
          onPointerCancel={() => {
            drag.current = null
          }}
        />
        {guides &&
          format.guides.map((g) => (
            <div
              key={g.label}
              aria-label={g.label}
              className="pointer-events-none absolute border border-dashed border-white"
              style={{
                left: g.x + '%',
                top: g.y + '%',
                width: g.width + '%',
                height: g.height + '%',
                borderRadius: g.round ? '50%' : 0,
                boxShadow: 'inset 0 0 0 1px #0008',
              }}
            >
              <span className="absolute top-0 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-black/70 px-1 text-[10px] text-white">
                {g.label}
              </span>
            </div>
          ))}
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <label>
          <input type="checkbox" checked={guides} onChange={(e) => setGuides(e.target.checked)} /> Safe-area
          guides
        </label>
        <Select label="Drag on canvas" value={move} options={['Photo', 'Text']} change={setMove} />
        {key === 'avatar' && (
          <label>
            <input type="checkbox" checked={art.round} onChange={(e) => change('round', e.target.checked)} />{' '}
            Round avatar
          </label>
        )}
      </div>
      {cardLabel && (
        <details className="rounded border p-3">
          <summary className="cursor-pointer font-medium">{cardLabel}</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {key !== 'og' && (
              <label>
                Post author
                <input className={inputClass} value={author} onChange={(e) => setAuthor(e.target.value)} />
              </label>
            )}
            {key !== 'xpost' && (
              <label>
                Link domain
                <input
                  className={inputClass}
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  placeholder="example.com"
                />
              </label>
            )}
          </div>
          <article
            aria-label={cardLabel + ' card'}
            className={
              'mx-auto mt-3 max-w-md overflow-hidden border bg-white text-zinc-900 ' +
              (key === 'xpost' ? 'rounded-2xl p-3' : 'rounded')
            }
          >
            {key !== 'og' && (
              <header className="px-3 py-2">
                <strong>{author || 'Author'}</strong>
                {key === 'xpost' && art.subtitle && <p className="mt-1">{art.subtitle}</p>}
              </header>
            )}
            <canvas
              ref={cardImage}
              aria-label="Artwork in feed"
              className={'block w-full ' + (key === 'xpost' ? 'rounded-xl border' : '')}
            />
            {key !== 'xpost' && (
              <div className={'space-y-1 px-3 py-2 ' + (key === 'linkedin' ? 'bg-slate-100' : 'bg-zinc-50')}>
                {domain.trim() && <small>{domain}</small>}
                {art.headline && <h3 className="font-semibold">{art.headline}</h3>}
                {art.subtitle && <p>{art.subtitle}</p>}
              </div>
            )}
          </article>
        </details>
      )}
      {fileError && <ErrorMessage>{fileError}</ErrorMessage>}
      <fieldset className="space-y-2">
        <legend className="font-medium">Background and photo</legend>
        <div className={grid}>
          <Select
            label="Background"
            value={art.background}
            options={['Solid', 'Gradient', 'Mesh', 'Dot pattern', 'Grain', 'Transparent']}
            change={(v) => change('background', v)}
          />
          <label>
            Background color
            <input
              type="color"
              className={inputClass}
              value={art.first}
              onChange={(e) => change('first', e.target.value)}
            />
          </label>
          {!['Solid', 'Transparent'].includes(art.background) && (
            <label>
              Accent color
              <input
                type="color"
                className={inputClass}
                value={art.second}
                onChange={(e) => change('second', e.target.value)}
              />
            </label>
          )}
          {file && (
            <>
              <Select
                label="Photo placement"
                value={art.fit}
                options={['Fill', 'Fit']}
                change={(v) => change('fit', v)}
              />
              <Slider
                label="Photo zoom"
                min={10}
                max={400}
                value={art.zoom}
                change={(v) => change('zoom', v)}
              />
              <Slider
                label="Photo horizontal position"
                min={-50}
                max={150}
                value={art.photoX}
                change={(v) => change('photoX', v)}
              />
              <Slider
                label="Photo vertical position"
                min={-50}
                max={150}
                value={art.photoY}
                change={(v) => change('photoY', v)}
              />
            </>
          )}
          <Slider label="Dark overlay" value={art.shade} change={(v) => change('shade', v)} />
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-medium">Text</legend>
        <div className={grid}>
          <label>
            Headline
            <textarea
              aria-label="Headline"
              className={inputClass}
              value={art.headline}
              onChange={(e) => change('headline', e.target.value)}
            />
          </label>
          <label>
            Subtitle
            <textarea
              aria-label="Subtitle"
              className={inputClass}
              value={art.subtitle}
              onChange={(e) => change('subtitle', e.target.value)}
            />
          </label>
          <label>
            Text color
            <input
              type="color"
              className={inputClass}
              value={art.ink}
              onChange={(e) => change('ink', e.target.value)}
            />
          </label>
          <Select
            label="Typeface"
            value={art.font}
            options={['system-ui', 'Georgia', 'Arial', 'monospace']}
            change={(v) => change('font', v)}
          />
          <Select
            label="Text alignment"
            value={art.align}
            options={['left', 'center', 'right']}
            change={(v) =>
              setArt((current) => ({
                ...current,
                align: v as CanvasTextAlign,
                textX: v === 'left' ? 8 : v === 'center' ? 50 : 92,
              }))
            }
          />
          <Slider
            label="Headline size"
            min={2}
            max={35}
            value={art.textSize}
            change={(v) => change('textSize', v)}
          />
          <Slider label="Text horizontal position" value={art.textX} change={(v) => change('textX', v)} />
          <Slider label="Text vertical position" value={art.textY} change={(v) => change('textY', v)} />
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-3">
        <Select
          label="File format"
          value={encoding}
          options={['png', 'jpeg']}
          change={(v) => setEncoding(v as 'png' | 'jpeg')}
        />
        <Button disabled={!!file && !image} onClick={() => void download()}>
          Download {encoding.toUpperCase()}
        </Button>
      </div>
      {error && <ErrorMessage>{error}</ErrorMessage>}
    </div>
  )
}
