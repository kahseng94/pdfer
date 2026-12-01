import { EMPTY_CROP, POINTS_PER_MM, type CropMargins, type OrganizeItem } from './organize'
import type { PDFDocumentProxy } from './pdf'

/** Edges are in displayed-page coordinates, matching Organize's crop controls. */
export function contentMargins(pixels: Uint8ClampedArray, width: number, height: number, renderScale: number): CropMargins {
  let left = width, top = height, right = -1, bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      if (pixels[offset + 3] && Math.min(pixels[offset], pixels[offset + 1], pixels[offset + 2]) < 249) {
        left = Math.min(left, x); right = Math.max(right, x)
        top = Math.min(top, y); bottom = Math.max(bottom, y)
      }
    }
  }
  if (right < 0) return { ...EMPTY_CROP }
  // Allow for antialiasing, rounded canvas bounds, and the 1 mm minimum retained page.
  const mm = (edge: number) => Math.max(0, (edge - 1) / renderScale - 2) / POINTS_PER_MM
  return { left: mm(left), right: mm(width - 1 - right), top: mm(top), bottom: mm(height - 1 - bottom) }
}

export async function detectPageCrops(doc: PDFDocumentProxy, items: readonly OrganizeItem[], positions: readonly number[], signal: AbortSignal) {
  const margins: Record<number, CropMargins> = {}
  for (const position of positions) {
    signal.throwIfAborted()
    const item = items[position - 1]
    const page = await doc.getPage(item.page)
    signal.throwIfAborted()
    const rotation = (page.rotate + item.rotation) % 360
    const original = page.getViewport({ rotation, scale: 1 })
    const scale = Math.min(1.5, 1700 / Math.max(original.width, original.height))
    const viewport = page.getViewport({ rotation, scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.ceil(viewport.width)); canvas.height = Math.max(1, Math.ceil(viewport.height))
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Could not inspect white margins.')
    const render = page.render({ canvas, viewport, background: '#ffffff' })
    const cancel = () => render.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await render.promise
      signal.throwIfAborted()
      margins[position] = contentMargins(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, scale)
    } finally {
      signal.removeEventListener('abort', cancel)
      canvas.width = 0; canvas.height = 0
    }
  }
  return margins
}
