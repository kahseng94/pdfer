import { useEffect, useState } from 'react'
import { runCatalog } from '../../types'

export function useDecoded(file: File | null, active: boolean) {
  const [state, setState] = useState<{ file: File; image?: HTMLImageElement; error?: string } | null>(null)
  useEffect(() => {
    if (!file || !active) return
    const controller = new AbortController()
    const source = file
    let url = ''
    async function decode(blob: Blob) {
      if (url) URL.revokeObjectURL(url)
      url = URL.createObjectURL(blob)
      const im = new Image()
      im.src = url
      await im.decode()
      return im
    }
    async function load() {
      let im: HTMLImageElement
      try {
        im = await decode(source)
      } catch {
        controller.signal.throwIfAborted()
        const answer = await runCatalog(
          'image-redact',
          { stage: 'Source preview' },
          [source],
          controller.signal,
        )
        controller.signal.throwIfAborted()
        if (!answer.file) throw new Error('Could not decode this image.')
        im = await decode(answer.file)
      }
      if (
        im.naturalWidth * im.naturalHeight > 24000000 ||
        Math.max(im.naturalWidth, im.naturalHeight) > 12000
      )
        throw new Error('Use an image of at most 24 megapixels and 12,000 pixels per side.')
      if (!controller.signal.aborted) setState({ file: source, image: im })
    }
    void load().catch((err: Error) => {
      if (!controller.signal.aborted) setState({ file: source, error: err.message })
    })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [file, active])
  return file === state?.file ? state : null
}

export async function canvasFile(canvas: HTMLCanvasElement, name: string) {
  return new Promise<File>((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(new File([blob], name, { type: blob.type }))
          : reject(new Error('Could not encode the canvas.')),
      'image/png',
    ),
  )
}
