import type { PdfSize, Redaction } from './documentTools'
import { withImageDpi } from './imageDpi'
import type { PDFDocumentProxy } from './pdf'

export type PdfMark = Redaction & { kind: 'Underline' | 'Comment'; message: string }

export async function readPageSizes(_file: File, doc: PDFDocumentProxy, signal: AbortSignal): Promise<{ sizes: PdfSize[] }> {
  if (doc.numPages > 1000) throw new Error('Split documents longer than 1000 pages before marking regions.')
  const sizes: PdfSize[] = []
  for (let number = 1; number <= doc.numPages; number++) {
    signal.throwIfAborted()
    const page = await doc.getPage(number)
    const { width, height } = page.getViewport({ scale: 1 })
    sizes.push({ width, height })
  }
  return { sizes }
}

/** Draw the chosen visible rectangle directly into the output, including rotated/cropped pages. */
export async function captureRegion(doc: PDFDocumentProxy, name: string, area: Redaction, dpi: number, signal: AbortSignal): Promise<File> {
  if (!Number.isInteger(dpi) || dpi < 1 || dpi > 65535) throw new Error('Enter a resolution between 1 and 65535 DPI.')
  const page = await doc.getPage(area.page)
  signal.throwIfAborted()
  const scale = dpi / 72
  const viewport = page.getViewport({ scale })
  const left = Math.floor(area.x * scale), top = Math.floor(area.y * scale)
  const width = Math.ceil((area.x + area.width) * scale) - left
  const height = Math.ceil((area.y + area.height) * scale) - top
  if (width < 1 || height < 1 || width > 16384 || height > 16384 || width * height > 32_000_000) throw new Error('Choose a smaller region or a lower resolution.')
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  const render = page.render({ canvas, viewport, transform: [1, 0, 0, 1, -left, -top], background: '#ffffff' })
  const cancel = () => render.cancel()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    await render.promise
    signal.throwIfAborted()
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not create the PNG.')), 'image/png'))
    const bytes = withImageDpi(new Uint8Array(await blob.arrayBuffer()), 'png', dpi)
    signal.throwIfAborted()
    return new File([bytes], `${name.replace(/\.pdf$/i, '')}_page-${area.page}_region.png`, { type: 'image/png' })
  } finally {
    signal.removeEventListener('abort', cancel)
    canvas.width = 0; canvas.height = 0
  }
}
