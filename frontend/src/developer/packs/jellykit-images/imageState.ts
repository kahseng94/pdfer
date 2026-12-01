import { useEffect, useRef, useState } from 'react'
import { runCatalog, type DevOutput, type FormValues } from '../../types'
import { useResult } from '../../../lib/result'

export function useSourcePreview(file: File | null, active: boolean) {
  const [preview, setPreview] = useState<{ file: File; url: string; width: number; height: number } | null>(
    null,
  )
  const [failure, setFailure] = useState<{ file: File; message: string } | null>(null)
  useEffect(() => {
    if (!file) return
    const controller = new AbortController()
    let url = ''
    async function load(source: File) {
      // Match the export raster, including EXIF orientation, HEIF and the first GIF frame.
      const response = await runCatalog(
        'image-redact',
        { stage: 'Source preview' },
        [source],
        controller.signal,
      )
      if (!response.file) throw new Error('Could not decode this image.')
      controller.signal.throwIfAborted()
      url = URL.createObjectURL(response.file)
      const im = new Image()
      im.src = url
      await im.decode()
      controller.signal.throwIfAborted()
      setFailure(null)
      setPreview({ file: source, url, width: im.naturalWidth, height: im.naturalHeight })
    }
    void load(file).catch((err: Error) => {
      if (!controller.signal.aborted) setFailure({ file, message: err.message })
    })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [file])
  return {
    source: active && preview?.file === file ? preview : null,
    error: failure?.file === file ? failure?.message : '',
  }
}

export function useImageRun(active: boolean, slug: string, values: FormValues, files: File[]) {
  const settings = JSON.stringify(values)
  const result = useResult<DevOutput>([...files, settings])
  const failures = useResult<string>([...files, settings])
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [active, settings, slug, files])
  async function run() {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    const done = result.begin(),
      fail = failures.begin()
    setBusy(true)
    try {
      const response = await runCatalog(slug, values, files, controller.signal)
      if (!controller.signal.aborted) done(response)
    } catch (err) {
      if (!controller.signal.aborted) fail((err as Error).message)
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setBusy(false)
      }
    }
  }
  return { run, busy, error: failures.value, output: result.value }
}
