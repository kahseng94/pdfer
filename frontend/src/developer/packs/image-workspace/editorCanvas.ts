export type Layer = {
  id: string
  kind: 'Text' | 'Rectangle' | 'Ellipse' | 'Arrow' | 'Drawing' | 'Photo'
  label: string
  x: number
  y: number
  w: number
  h: number
  opacity: number
  color: string
  text: string
  size: number
  visible: boolean
  image?: HTMLImageElement
  points?: [number, number][]
}
export type Edits = {
  left: number
  top: number
  width: number
  height: number
  turns: number
  brightness: number
  contrast: number
  saturation: number
  look: string
}
export const initial: Edits = {
  left: 0,
  top: 0,
  width: 100,
  height: 100,
  turns: 0,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  look: 'Original',
}
export const filters: Record<string, string> = {
  Original: '',
  Noir: 'grayscale(1) contrast(1.35)',
  Sepia: 'sepia(.9)',
  Warm: 'sepia(.3) saturate(1.25)',
  Cool: 'sepia(.25) hue-rotate(153deg)',
  Cinematic: 'saturate(.72) contrast(1.16)',
  Fade: 'saturate(.68) contrast(.82) brightness(1.12)',
  Matte: 'saturate(.8) contrast(.76)',
}
export function bounds(source: HTMLImageElement, edits: Edits) {
  const x = Math.min(source.naturalWidth - 1, Math.round((source.naturalWidth * edits.left) / 100))
  const y = Math.min(source.naturalHeight - 1, Math.round((source.naturalHeight * edits.top) / 100))
  const w = Math.max(
    1,
    Math.min(source.naturalWidth - x, Math.round((source.naturalWidth * edits.width) / 100)),
  )
  const h = Math.max(
    1,
    Math.min(source.naturalHeight - y, Math.round((source.naturalHeight * edits.height) / 100)),
  )
  return { x, y, w, h, width: edits.turns % 2 ? h : w, height: edits.turns % 2 ? w : h }
}
function layer(ctx: CanvasRenderingContext2D, l: Layer, w: number, h: number) {
  if (!l.visible) return
  const x = (l.x * w) / 100,
    y = (l.y * h) / 100,
    a = (l.w * w) / 100,
    b = (l.h * h) / 100
  ctx.save()
  ctx.globalAlpha = l.opacity / 100
  ctx.fillStyle = ctx.strokeStyle = l.color
  ctx.translate(x - a / 2, y - b / 2)
  if (l.kind === 'Rectangle') ctx.fillRect(0, 0, a, b)
  if (l.kind === 'Ellipse') {
    ctx.beginPath()
    ctx.ellipse(a / 2, b / 2, a / 2, b / 2, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  if (l.kind === 'Photo' && l.image) ctx.drawImage(l.image, 0, 0, a, b)
  if (l.kind === 'Text') {
    const size = (Math.min(w, h) * l.size) / 100
    ctx.font = '600 ' + size + 'px system-ui'
    ctx.textBaseline = 'top'
    const lines = l.text.split('\n')
    for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], 0, i * size * 1.18, a)
  }
  if (l.kind === 'Arrow') {
    ctx.lineWidth = Math.max(1, (Math.min(w, h) * l.size) / 1200)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(0, b)
    ctx.lineTo(a, 0)
    ctx.lineTo(a * 0.68, b * 0.12)
    ctx.moveTo(a, 0)
    ctx.lineTo(a * 0.91, b * 0.38)
    ctx.stroke()
  }
  if (l.kind === 'Drawing' && l.points?.length) {
    ctx.lineWidth = Math.max(1, (Math.min(w, h) * l.size) / 1200)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    for (const [i, [px, py]] of l.points.entries()) {
      if (i === 0) ctx.moveTo(px * a, py * b)
      else ctx.lineTo(px * a, py * b)
    }
    ctx.stroke()
  }
  ctx.restore()
}
export function paint(
  canvas: HTMLCanvasElement,
  source: HTMLImageElement,
  edits: Edits,
  layers: Layer[],
  limit = Infinity,
) {
  const crop = bounds(source, edits),
    scale = Math.min(1, limit / Math.max(crop.width, crop.height))
  canvas.width = Math.max(1, Math.round(crop.width * scale))
  canvas.height = Math.max(1, Math.round(crop.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas drawing is unavailable.')
  ctx.scale(canvas.width / crop.width, canvas.height / crop.height)
  ctx.save()
  ctx.translate(crop.width / 2, crop.height / 2)
  ctx.rotate((edits.turns * Math.PI) / 2)
  ctx.filter = (
    'brightness(' +
    edits.brightness +
    '%) contrast(' +
    edits.contrast +
    '%) saturate(' +
    edits.saturation +
    '%) ' +
    filters[edits.look]
  ).trim()
  ctx.drawImage(source, crop.x, crop.y, crop.w, crop.h, -crop.w / 2, -crop.h / 2, crop.w, crop.h)
  ctx.restore()
  for (const item of layers) layer(ctx, item, crop.width, crop.height)
}
