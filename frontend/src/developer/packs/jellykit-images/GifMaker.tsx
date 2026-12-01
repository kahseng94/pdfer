import { RenderedImage } from './RenderedImage'
import { useMemo, useState } from 'react'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'
import { useImageRun } from './imageState'

type Frame = { id: string; file: File }
export function GifMaker({ active }: { active: boolean }) {
  const [frames, setFrames] = useState<Frame[]>([]),
    [delay, setDelay] = useState('200'),
    [loops, setLoops] = useState('0')
  const [fit, setFit] = useState('Fit inside'),
    [background, setBackground] = useState('#ffffff')
  const files = useMemo(() => frames.map((row) => row.file), [frames])
  const task = useImageRun(active, 'gif-maker', { delay, loops, fit, background }, files)
  function move(i: number, to: number) {
    if (to < 0 || to >= frames.length) return
    setFrames((old) => {
      const next = [...old]
      ;[next[i], next[to]] = [next[to], next[i]]
      return next
    })
  }
  return (
    <div className="space-y-4">
      <label>
        Image frames
        <input
          type="file"
          aria-label="Image frames"
          multiple
          accept="image/*,.heic,.heif,.tif,.tiff"
          className={FIELD + ' block w-full'}
          onChange={(e) => {
            const added = Array.from(e.target.files ?? []).map((file) => ({ id: crypto.randomUUID(), file }))
            setFrames((old) => [...old, ...added])
            e.target.value = ''
          }}
        />
      </label>
      {!!frames.length && (
        <ol aria-label="Playback order" className="max-h-60 space-y-2 overflow-auto">
          {frames.map((item, i) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3 rounded border p-2 text-sm">
              <span className="min-w-0 flex-1 break-all">
                {i + 1}. {item.file.name}
              </span>
              <button
                type="button"
                disabled={i === 0}
                aria-label={'Move frame ' + (i + 1) + ' earlier'}
                onClick={() => move(i, i - 1)}
              >
                Earlier
              </button>
              <button
                type="button"
                disabled={i === frames.length - 1}
                aria-label={'Move frame ' + (i + 1) + ' later'}
                onClick={() => move(i, i + 1)}
              >
                Later
              </button>
              <button
                type="button"
                aria-label={'Remove frame ' + (i + 1)}
                onClick={() => setFrames((old) => old.filter((f) => f.id !== item.id))}
              >
                Remove
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          Frame delay (ms)
          <input
            className={FIELD + ' block'}
            type="number"
            aria-label="Frame delay (ms)"
            min={10}
            max={60000}
            step={10}
            value={delay}
            onChange={(e) => setDelay(e.target.value)}
          />
        </label>
        <label>
          Repeats (0 for infinite)
          <input
            className={FIELD + ' block'}
            type="number"
            aria-label="Repeats"
            min={0}
            max={65535}
            value={loops}
            onChange={(e) => setLoops(e.target.value)}
          />
        </label>
        <label>
          Frame fit
          <select
            className={FIELD + ' block'}
            aria-label="Frame fit"
            value={fit}
            onChange={(e) => setFit(e.target.value)}
          >
            <option>Fit inside</option>
            <option>Fill and crop</option>
          </select>
        </label>
        <label>
          Background
          <input
            className={FIELD + ' block'}
            aria-label="Frame background"
            type="color"
            value={background}
            onChange={(e) => setBackground(e.target.value)}
          />
        </label>
      </div>
      <p className="text-sm">The first frame sets the animation dimensions.</p>
      <Button disabled={frames.length < 2 || task.busy} onClick={() => void task.run()}>
        {task.busy ? 'Building GIF…' : 'Build GIF'}
      </Button>
      {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
      {task.output?.file && <RenderedImage file={task.output.file} />}
    </div>
  )
}
