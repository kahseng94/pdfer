import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'
import { saveFile } from '../../../lib/api'
import { runCatalog } from '../../types'
type Result = {
  text: string
  width: number
  height: number
  viewBox: string
  before: number
  after: number
  elements: Record<string, number>
  removed: Record<string, number>
}
const sample =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><circle cx="80" cy="50" r="40" fill="#34766b"/></svg>'
const fields: [string, string, string[]][] = [
  ['metadata', 'Editor metadata', ['Remove', 'Keep']],
  ['groups', 'Groups', ['Remove empty groups', 'Keep']],
  ['comments', 'Comments', ['Remove', 'Keep']],
  ['titles', 'Title and description', ['Keep', 'Remove']],
  ['whitespace', 'Whitespace', ['Minify', 'Keep']],
  ['round', 'Path coordinates', ['Keep exact', 'Round path coordinates']],
]
function SvgPreview({ text }: { text: string }) {
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (!ref.current) return
    const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }))
    ref.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [text])
  return (
    <img
      ref={ref}
      alt="Sanitized SVG preview"
      className="h-56 w-full rounded border bg-white object-contain"
    />
  )
}

async function rasterize(result: Result, width: number, height: number) {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    Math.min(width, height) < 1 ||
    Math.max(width, height) > 12000 ||
    width * height > 24000000
  )
    throw new Error('Choose dimensions of 1–12,000 pixels per side and at most 24 megapixels.')
  const svg = new DOMParser().parseFromString(result.text, 'image/svg+xml').documentElement
  if (!svg.hasAttribute('viewBox')) svg.setAttribute('viewBox', '0 0 ' + result.width + ' ' + result.height)
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(height))
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }),
  )
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas export is unavailable.')
    ctx.drawImage(image, 0, 0, width, height)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the PNG.'))),
        'image/png',
      ),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function SvgWorkspace({ slug, active }: { slug: string; active: boolean }) {
  const [source, setSource] = useState(sample),
    [fileName, setFileName] = useState('artwork')
  const [options, setOptions] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(fields.map(([key, , choices]) => [key, choices[0]])),
    round: slug === 'svg-optimizer' ? 'Round path coordinates' : 'Keep exact',
    precision: '3',
  }))
  const [mode, setMode] = useState('Scale'),
    [scale, setScale] = useState('1'),
    [width, setWidth] = useState('1200')
  const [response, setResponse] = useState<{ request: object; result?: Result; error?: string } | null>(null)
  const [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false)
  const input = useMemo(() => ({ ...options, input: source }), [options, source])
  const [upload, setUpload] = useState<File | null>(null)
  useEffect(() => {
    if (!upload) return
    let current = true
    void upload
      .text()
      .then((text) => {
        if (current) {
          setSource(text)
          setFileName(upload.name.replace(/\.svg$/i, '') || 'artwork')
          setNotice('')
        }
      })
      .catch(() => {
        if (current) setNotice('This file could not be read.')
      })
    return () => {
      current = false
    }
  }, [upload])
  useEffect(() => {
    if (!active || !source.trim()) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const data = await runCatalog(slug, input, [], controller.signal)
        if (!controller.signal.aborted) setResponse({ request: input, result: data as Result })
      } catch (err) {
        if (!controller.signal.aborted) setResponse({ request: input, error: (err as Error).message })
      }
    }, 180)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [active, slug, input, source])
  const current = response?.request === input ? response : null,
    result = current?.result
  const w = result ? Math.round(mode === 'Scale' ? result.width * Number(scale) : Number(width)) : 0
  const h = result ? Math.round((w * result.height) / result.width) : 0
  const validSize = w > 0 && h > 0 && Math.max(w, h) <= 12000 && w * h <= 24000000
  async function png() {
    if (!result) return
    setBusy(true)
    setNotice('')
    try {
      const blob = await rasterize(result, w, h)
      saveFile(new File([blob], fileName + '-' + w + 'x' + h + '.png', { type: blob.type }))
    } catch (err) {
      setNotice((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-4 text-sm">
      <label className="block">
        Open SVG
        <input
          className={FIELD + ' block w-full'}
          type="file"
          accept=".svg,image/svg+xml"
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null
            if (file && file.size > 8 * 1024 * 1024) {
              setNotice('Use an SVG file of 8 MiB or less.')
              setUpload(null)
            } else setUpload(file)
          }}
        />
      </label>
      <label className="block">
        SVG source
        <textarea
          aria-label="SVG source"
          className={FIELD + ' block min-h-24 w-full font-mono'}
          value={source}
          spellCheck={false}
          onChange={(e) => {
            setUpload(null)
            setNotice('')
            setSource(e.target.value)
          }}
        />
      </label>
      <details open={slug === 'svg-optimizer'}>
        <summary className="cursor-pointer">Optimization settings</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {fields.map(([key, label, items]) => (
            <label key={key}>
              {label}
              <select
                aria-label={label}
                className={FIELD + ' block w-full'}
                value={options[key]}
                onChange={(e) => setOptions({ ...options, [key]: e.target.value })}
              >
                {items.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
          ))}
          {options.round === 'Round path coordinates' && (
            <label>
              Path decimal places
              <input
                type="number"
                min={0}
                max={12}
                className={FIELD + ' block w-full'}
                value={options.precision}
                onChange={(e) => setOptions({ ...options, precision: e.target.value })}
              />
            </label>
          )}
        </div>
      </details>
      {current?.error && <ErrorMessage>{current.error}</ErrorMessage>}
      {!current && source.trim() && <p role="status">Processing SVG…</p>}
      {result && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <section>
              <h3 className="font-medium">Rendered SVG</h3>
              <SvgPreview text={result.text} />
            </section>
            <label>
              Sanitized source
              <textarea
                aria-label="Sanitized source"
                readOnly
                value={result.text}
                className={FIELD + ' block h-56 w-full font-mono'}
              />
            </label>
          </div>
          <p>
            {Number(result.width.toFixed(2))} × {Number(result.height.toFixed(2))} px ·{' '}
            {Object.values(result.elements).reduce((a, b) => a + b, 0)} elements ·{' '}
            {result.before.toLocaleString()} → {result.after.toLocaleString()} bytes
          </p>
          <details>
            <summary className="cursor-pointer">SVG inspection</summary>
            <p>ViewBox · {result.viewBox || 'unspecified'}</p>
            <p>
              Elements ·{' '}
              {Object.entries(result.elements)
                .map(([name, n]) => name + ' (' + n + ')')
                .join(', ')}
            </p>
            <p>
              Removed ·{' '}
              {Object.entries(result.removed)
                .map(([name, n]) => name + ' (' + n + ')')
                .join(', ') || 'None'}
            </p>
          </details>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(result.text)
                  setNotice('Copied SVG.')
                } catch {
                  setNotice('Select the sanitized source to copy it.')
                }
              }}
            >
              Copy SVG
            </Button>
            <Button
              onClick={() =>
                saveFile(new File([result.text], fileName + '-clean.svg', { type: 'image/svg+xml' }))
              }
            >
              Download SVG
            </Button>
          </div>
          <fieldset className="flex flex-wrap items-end gap-3">
            <legend className="mb-2 font-medium">PNG export</legend>
            <label>
              Size by
              <select
                aria-label="Size by"
                className={FIELD + ' block'}
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                <option>Scale</option>
                <option>Width</option>
              </select>
            </label>
            {mode === 'Scale' ? (
              <label>
                Scale factor
                <input
                  type="number"
                  min=".01"
                  step=".25"
                  className={FIELD + ' block w-24'}
                  value={scale}
                  onChange={(e) => setScale(e.target.value)}
                />
              </label>
            ) : (
              <label>
                Output width (px)
                <input
                  type="number"
                  min="1"
                  max="12000"
                  className={FIELD + ' block w-32'}
                  value={width}
                  onChange={(e) => setWidth(e.target.value)}
                />
              </label>
            )}
            <Button disabled={!validSize || busy} onClick={() => void png()}>
              {busy ? 'Encoding…' : 'Download PNG'}
            </Button>
            <span>
              {w} × {h} px
            </span>
          </fieldset>
          {!validSize && (
            <p role="status">Choose dimensions of 1–12,000 pixels per side and at most 24 megapixels.</p>
          )}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </div>
  )
}
