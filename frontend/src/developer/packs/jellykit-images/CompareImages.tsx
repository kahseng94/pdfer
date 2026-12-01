import { useMemo, useState } from 'react'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'
import { saveFile } from '../../../lib/api'
import { useImageRun, useSourcePreview } from './imageState'

export function CompareImages({ active }: { active: boolean }) {
  const [first, setFirst] = useState<File | null>(null),
    [second, setSecond] = useState<File | null>(null)
  const [slide, setSlide] = useState(50),
    [tolerance, setTolerance] = useState(0)
  const a = useSourcePreview(first, active),
    b = useSourcePreview(second, active)
  const files = useMemo(() => (first && second ? [first, second] : []), [first, second])
  const task = useImageRun(active, 'image-compare', { tolerance: String(tolerance) }, files)
  const width = Math.max(a.source?.width || 1, b.source?.width || 1),
    height = Math.max(a.source?.height || 1, b.source?.height || 1)
  async function saveDifference() {
    const data = task.output?.image
    if (!data) return
    const bytes = Uint8Array.from(atob(data.split(',')[1]), (c) => c.charCodeAt(0))
    saveFile(new File([bytes], 'image-difference.png', { type: 'image/png' }))
  }
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          Left image
          <input
            className={FIELD + ' block w-full'}
            aria-label="Left image"
            type="file"
            accept="image/*,.heif,.heic,.tif,.tiff"
            onChange={(e) => setFirst(e.target.files?.[0] ?? null)}
          />
        </label>
        <label>
          Right image
          <input
            className={FIELD + ' block w-full'}
            aria-label="Right image"
            type="file"
            accept="image/*,.heif,.heic,.tif,.tiff"
            onChange={(e) => setSecond(e.target.files?.[0] ?? null)}
          />
        </label>
      </div>
      {(a.error || b.error) && <ErrorMessage>{a.error || b.error}</ErrorMessage>}
      {a.source && b.source && (
        <>
          <p className="text-sm">
            Left {a.source.width} × {a.source.height} px · Right {b.source.width} × {b.source.height} px. Both
            images share a top-left origin.
          </p>
          <div
            className="relative mx-auto overflow-hidden rounded border border-zinc-300 bg-zinc-100"
            aria-label="Image comparison"
            style={{
              aspectRatio: width + '/' + height,
              width: 'min(100%, 760px, ' + (55 * width) / height + 'vh)',
            }}
          >
            <img
              alt="Right comparison image"
              className="absolute left-0 top-0"
              style={{ width: (100 * b.source.width) / width + '%', maxWidth: 'none' }}
              src={b.source.url}
            />
            <div
              className="absolute inset-0 bg-zinc-100"
              style={{ clipPath: 'inset(0 ' + (100 - slide) + '% 0 0)' }}
            >
              <img
                alt="Left comparison image"
                className="absolute left-0 top-0"
                style={{ width: (100 * a.source.width) / width + '%', maxWidth: 'none' }}
                src={a.source.url}
              />
            </div>
            <div
              className="pointer-events-none absolute inset-y-0 border-l-2 border-rose-500"
              style={{ left: slide + '%' }}
            />
          </div>
          <label className="block text-sm">
            Comparison divider · {slide}%
            <input
              aria-label="Comparison divider"
              type="range"
              min={0}
              max={100}
              value={slide}
              onChange={(e) => setSlide(Number(e.target.value))}
              className="block w-full"
            />
          </label>
          <label className="block text-sm">
            Difference tolerance · {tolerance}/255
            <input
              aria-label="Difference tolerance"
              type="range"
              min={0}
              max={254}
              value={tolerance}
              onChange={(e) => setTolerance(Number(e.target.value))}
              className="block w-full"
            />
          </label>
          <Button disabled={task.busy} onClick={() => void task.run()}>
            {task.busy ? 'Comparing…' : 'Show pixel differences'}
          </Button>
          {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
          {task.output?.image && (
            <section aria-label="Difference result" className="space-y-2">
              <img className="max-h-96 max-w-full" src={task.output.image} alt="Changed pixels in orange" />
              <p role="status">{task.output.text}</p>
              <button type="button" className="ui-button" onClick={() => void saveDifference()}>
                Download difference PNG
              </button>
            </section>
          )}
        </>
      )}
    </div>
  )
}
