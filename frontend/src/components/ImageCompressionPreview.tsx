import { useEffect, useRef, useState } from 'react'
import { compressImages, type CompressLevel, type ImageFormat } from '../lib/api'
import { FILE_KINDS } from '../lib/files'
import { formatSize } from '../lib/pdf'
import { ErrorMessage, FIELD } from './ui'

export function ImageFolder({ onFiles }: { onFiles: (files: File[]) => void }) {
  return (
    <label className="block text-sm">
      Add an image folder, including subfolders
      <input
        type="file"
        multiple
        {...{ webkitdirectory: '' }}
        className={FIELD + ' mt-1 block w-full'}
        onChange={(e) => {
          onFiles(
            Array.from(e.target.files ?? []).filter(
              (f) => FILE_KINDS.compressible.is(f) && !FILE_KINDS.pdf.is(f),
            ),
          )
          e.target.value = ''
        }}
      />
    </label>
  )
}

function EncodedPreview({
  file,
  level,
  format,
  limit,
}: {
  file: File
  level: CompressLevel
  format: ImageFormat
  limit?: number
}) {
  const [answer, setAnswer] = useState<{
    file: File
    level: CompressLevel
    format: ImageFormat
    limit?: number
    output?: File
    error?: string
  } | null>(null)
  const preview = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    const settings = { file, level, format, limit }
    const timer = window.setTimeout(async () => {
      try {
        const result = await compressImages([file], level, format, limit, controller.signal)
        if (!controller.signal.aborted) setAnswer({ ...settings, output: result.file })
      } catch (err) {
        if (!controller.signal.aborted) setAnswer({ ...settings, error: (err as Error).message })
      }
    }, 200)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [file, level, format, limit])
  const current =
    answer?.file === file && answer.level === level && answer.format === format && answer.limit === limit
      ? answer
      : null
  const output = current?.output
  useEffect(() => {
    if (!output || !preview.current) return
    const url = URL.createObjectURL(output)
    preview.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [output])
  if (current?.error) return <ErrorMessage>{current.error}</ErrorMessage>
  return output ? (
    <figure className="space-y-1">
      <img ref={preview} alt="Image compression preview" className="max-h-80 max-w-full rounded border" />
      <figcaption>
        {formatSize(file.size)} → {formatSize(output.size)}
      </figcaption>
    </figure>
  ) : (
    <p role="status">Rendering preview…</p>
  )
}

export function ImageCompressionPreview({
  files,
  level,
  format,
  limit,
}: {
  files: File[]
  level: CompressLevel
  format: ImageFormat
  limit?: number
}) {
  const [open, setOpen] = useState(false),
    [index, setIndex] = useState(0)
  const selected = Math.min(index, files.length - 1)
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)} className="space-y-2 rounded border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Live compression preview</summary>
      {open && files.length > 1 && (
        <label>
          Preview image
          <select
            aria-label="Preview image"
            className={FIELD + ' ml-2'}
            value={selected}
            onChange={(e) => setIndex(+e.target.value)}
          >
            {files.map((f, i) => (
              <option key={i} value={i}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {open && files[selected] && (
        <EncodedPreview file={files[selected]} level={level} format={format} limit={limit} />
      )}
    </details>
  )
}
