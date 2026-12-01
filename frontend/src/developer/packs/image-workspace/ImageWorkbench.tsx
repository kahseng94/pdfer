import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'
import { rasterSvg } from '../../../lib/rasterSvg'
import { saveFile } from '../../../lib/api'
import { runCatalog, type DevTool } from '../../types'
import { useDecoded } from './imageFiles'

export function ImageWorkbench({ slug, active }: { slug: string; active: boolean }) {
  const [tool, setTool] = useState<DevTool | null>(null),
    [error, setError] = useState('')
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    void fetch('/api/catalog/tools', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load image controls.')
        const tools: DevTool[] = await response.json()
        const selected = tools.find((t) => t.id === slug)
        if (!selected) throw new Error('The image tool is unavailable.')
        if (!controller.signal.aborted) setTool(selected)
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setError(err.message)
      })
    return () => controller.abort()
  }, [slug, active])
  if (error) return <ErrorMessage>{error}</ErrorMessage>
  return tool?.id === slug ? (
    <ImageSettings tool={tool} active={active} />
  ) : (
    <p role="status">Loading controls…</p>
  )
}

const ranges: Record<string, [number, number, number]> = {
  angle: [-45, 45, 0.1],
  quality: [1, 100, 1],
  strength: [0, 100, 1],
  tolerance: [0, 255, 1],
  softness: [0, 255, 1],
  defringe: [0, 100, 1],
}
function ImageSettings({ tool, active }: { tool: DevTool; active: boolean }) {
  const [file, setFile] = useState<File | null>(null)
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(tool.fields.map((f) => [f.key, f.default])),
  )
  const [answer, setAnswer] = useState<{
    source: File
    settings: object
    output?: File
    error?: string
  } | null>(null)
  const processed = useRef<HTMLImageElement>(null)
  const [pick, setPick] = useState(false)
  const decoded = useDecoded(file, active),
    original = decoded?.image
  const result = answer?.source === file && answer?.settings === values ? answer : null
  const raster = useRef<{ file: File; rendered: File } | null>(null)
  const img = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (!file || !active) return
    const source = file,
      controller = new AbortController()
    const timeout = window.setTimeout(async () => {
      try {
        let prepared = raster.current?.file === source ? raster.current.rendered : null
        if (!prepared) {
          prepared = await rasterSvg(source, controller.signal)
          controller.signal.throwIfAborted()
          raster.current = { file: source, rendered: prepared }
        }
        const answer = await runCatalog(tool.id, values, [prepared], controller.signal)
        if (!answer.file) throw new Error('The tool did not produce an image.')
        if (!controller.signal.aborted) setAnswer({ source, settings: values, output: answer.file })
      } catch (err) {
        if (!controller.signal.aborted) setAnswer({ source, settings: values, error: (err as Error).message })
      }
    }, 180)
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [file, values, active, tool.id])
  const output = result?.output
  useEffect(() => {
    if (!output || !processed.current) return
    const url = URL.createObjectURL(output)
    processed.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [output])
  function sample(e: MouseEvent<HTMLImageElement>) {
    if (!original || !pick || !img.current) return
    const rect = img.current.getBoundingClientRect()
    const x = Math.max(
      0,
      Math.min(
        original.naturalWidth - 1,
        Math.floor(((e.clientX - rect.left) * original.naturalWidth) / rect.width),
      ),
    )
    const y = Math.max(
      0,
      Math.min(
        original.naturalHeight - 1,
        Math.floor(((e.clientY - rect.top) * original.naturalHeight) / rect.height),
      ),
    )
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(original, x, y, 1, 1, 0, 0, 1, 1)
    const rgb = Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
    setValues((prev) => ({ ...prev, key: '#' + rgb.map((n) => n.toString(16).padStart(2, '0')).join('') }))
    setPick(false)
  }
  return (
    <div className="space-y-4 text-sm">
      <label className="block">
        Source image
        <input
          className={FIELD + ' block w-full'}
          type="file"
          accept="image/*,.svg,.heic,.heif"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null)
            setPick(false)
          }}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tool.fields
          .filter((f) => f.kind !== 'file')
          .map((f) => {
            const range = ranges[f.key],
              change = (value: string) => setValues((prev) => ({ ...prev, [f.key]: value }))
            const label = f.key === 'quality' && values.format === 'PNG' ? 'PNG compression effort' : f.label
            return (
              <label key={f.key}>
                {label}
                {range && ' · ' + values[f.key]}
                {f.kind === 'select' ? (
                  <select
                    aria-label={label}
                    className={FIELD + ' block w-full'}
                    value={values[f.key]}
                    onChange={(e) => change(e.target.value)}
                  >
                    {f.options.map((option) => (
                      <option key={option}>{option}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    className={range ? 'block w-full' : FIELD + ' block w-full'}
                    type={range ? 'range' : f.kind}
                    min={range?.[0]}
                    max={range?.[1]}
                    step={range?.[2]}
                    aria-label={label}
                    value={values[f.key]}
                    onChange={(e) => change(e.target.value)}
                  />
                )}
              </label>
            )
          })}
      </div>
      {values.key !== undefined && original && (
        <Button aria-pressed={pick} onClick={() => setPick((v) => !v)}>
          {pick ? 'Click a background pixel in the original' : 'Pick color from original'}
        </Button>
      )}
      {file && (
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <figure>
            <figcaption>Original · {file.size.toLocaleString()} bytes</figcaption>
            {original && (
              <img
                ref={img}
                src={original.src}
                onClick={sample}
                alt="Original image"
                className={'max-h-80 max-w-full rounded border ' + (pick ? 'cursor-crosshair' : '')}
              />
            )}
          </figure>
          <figure>
            <figcaption>Result{output && ' · ' + output.size.toLocaleString() + ' bytes'}</figcaption>
            {output && (
              <img
                ref={processed}
                alt="Processed image"
                className="max-h-80 max-w-full rounded border bg-zinc-200"
              />
            )}
            {!result && <p role="status">Rendering preview…</p>}
          </figure>
        </div>
      )}
      {(decoded?.error || result?.error) && <ErrorMessage>{result?.error || decoded?.error}</ErrorMessage>}
      {output && <Button onClick={() => saveFile(output)}>Download {output.name}</Button>}
    </div>
  )
}
