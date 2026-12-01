export type Guide = { label: string; x: number; y: number; width: number; height: number; round?: boolean }
type Format = { label: string; width: number; height: number; guides: Guide[] }
const safe = (label: string, x: number, y: number, width: number, height: number): Guide => ({
  label,
  x,
  y,
  width,
  height,
})
const inset = [safe('Text safe area', 5, 5, 90, 90)]
const avatar = { ...safe('Avatar overlap', 3, 61, 19, 57), round: true }
export const formats: Record<string, Format> = {
  square: { label: 'Instagram square', width: 1080, height: 1080, guides: inset },
  portrait: { label: 'Instagram portrait', width: 1080, height: 1350, guides: inset },
  story: {
    label: 'Instagram Story / Reel',
    width: 1080,
    height: 1920,
    guides: [safe('Story safe area', 6, 13, 88, 73)],
  },
  xpost: { label: 'X post', width: 1600, height: 900, guides: inset },
  xheader: {
    label: 'X header',
    width: 1500,
    height: 500,
    guides: [safe('Header safe area', 4, 12, 92, 76), avatar],
  },
  linkedin: { label: 'LinkedIn feed / article', width: 1200, height: 627, guides: inset },
  linkedbanner: {
    label: 'LinkedIn banner',
    width: 1584,
    height: 396,
    guides: [safe('Banner safe area', 18, 10, 77, 80), { ...avatar, width: 15, height: 60 }],
  },
  thumbnail: {
    label: 'YouTube thumbnail',
    width: 1280,
    height: 720,
    guides: [safe('Title safe area', 4, 5, 92, 83), safe('Duration badge', 85, 88, 13, 9)],
  },
  channel: {
    label: 'YouTube channel banner',
    width: 2560,
    height: 1440,
    guides: [
      safe('TV', 0, 0, 100, 100),
      safe('Desktop', 0, 35.3125, 100, 29.375),
      safe('Mobile', 19.8047, 35.3125, 60.3906, 29.375),
    ],
  },
  og: { label: 'Open Graph link card', width: 1200, height: 630, guides: inset },
  facebook: { label: 'Facebook cover', width: 1640, height: 624, guides: inset },
  pinterest: { label: 'Pinterest pin', width: 1000, height: 1500, guides: inset },
  avatar: {
    label: 'Profile picture',
    width: 800,
    height: 800,
    guides: [{ ...safe('Circular profile crop', 0, 0, 100, 100), round: true }],
  },
}

export type Art = {
  background: string
  first: string
  second: string
  fit: string
  zoom: number
  photoX: number
  photoY: number
  headline: string
  subtitle: string
  ink: string
  align: CanvasTextAlign
  font: string
  textSize: number
  textX: number
  textY: number
  shade: number
  round: boolean
}
export const defaults: Art = {
  background: 'Solid',
  first: '#183c39',
  second: '#699a91',
  fit: 'Fill',
  zoom: 100,
  photoX: 50,
  photoY: 50,
  headline: '',
  subtitle: '',
  ink: '#ffffff',
  align: 'left',
  font: 'system-ui',
  textSize: 11,
  textX: 8,
  textY: 34,
  shade: 0,
  round: false,
}

function paintBackground(ctx: CanvasRenderingContext2D, w: number, h: number, art: Art) {
  if (art.background === 'Transparent') return
  ctx.fillStyle = art.first
  ctx.fillRect(0, 0, w, h)
  if (art.background === 'Gradient' || art.background === 'Mesh') {
    const gradient =
      art.background === 'Mesh'
        ? ctx.createRadialGradient(w * 0.2, h * 0.7, 0, w * 0.2, h * 0.7, Math.max(w, h) * 0.9)
        : ctx.createLinearGradient(0, 0, w, h)
    gradient.addColorStop(0, art.first)
    gradient.addColorStop(0.7, art.second)
    if (art.background === 'Mesh') gradient.addColorStop(1, art.first)
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, w, h)
  } else if (art.background === 'Dot pattern') {
    const gap = Math.max(8, Math.min(w, h) / 22)
    ctx.fillStyle = art.second
    for (let y = gap / 2; y < h; y += gap) {
      for (let x = gap / 2; x < w; x += gap) {
        ctx.beginPath()
        ctx.arc(x, y, gap / 8, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  } else if (art.background === 'Grain') {
    let seed = 17
    const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) | 0) >>> 0) / 4294967296
    ctx.fillStyle = art.second
    ctx.globalAlpha = 0.45
    const pixel = Math.max(1, Math.min(w, h) / 450)
    for (let i = 0; i < 18000; i++) ctx.fillRect(random() * w, random() * h, pixel, pixel)
    ctx.globalAlpha = 1
  }
}

function drawCopy(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  width: number,
  size: number,
  font: string,
  weight: number,
) {
  ctx.font = weight + ' ' + size + 'px ' + font
  for (const paragraph of text.split('\n')) {
    let line = ''
    for (const word of paragraph.trim().split(/\s+/)) {
      const next = line ? line + ' ' + word : word
      if (line && ctx.measureText(next).width > width) {
        ctx.fillText(line, x, y, width)
        y += size * 1.14
        line = word
      } else line = next
    }
    ctx.fillText(line, x, y, width)
    y += size * 1.14
  }
  return y
}

/** Draw only exportable content. DOM overlays never enter the exported bitmap. */
export function drawSocial(canvas: HTMLCanvasElement, format: Format, art: Art, image?: HTMLImageElement) {
  const { width: w, height: h } = format
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas drawing is unavailable.')
  ctx.save()
  if (art.round) {
    ctx.beginPath()
    ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
    ctx.clip()
  }
  paintBackground(ctx, w, h, art)
  if (image) {
    const scale =
      ((art.fit === 'Fill' ? Math.max : Math.min)(w / image.naturalWidth, h / image.naturalHeight) *
        art.zoom) /
      100
    const width = image.naturalWidth * scale,
      height = image.naturalHeight * scale
    ctx.drawImage(
      image,
      (w - width) / 2 + ((art.photoX - 50) * w) / 100,
      (h - height) / 2 + ((art.photoY - 50) * h) / 100,
      width,
      height,
    )
  }
  if (art.shade) {
    ctx.fillStyle = 'rgb(0 0 0 / ' + art.shade + '%)'
    ctx.fillRect(0, 0, w, h)
  }
  const x = (w * art.textX) / 100,
    size = (Math.min(w, h) * art.textSize) / 100
  let y = (h * art.textY) / 100
  const width = Math.max(
    w * 0.08,
    (art.align === 'center' ? 2 * Math.min(x, w - x) : art.align === 'right' ? x : w - x) - w * 0.035,
  )
  ctx.fillStyle = art.ink
  ctx.textAlign = art.align
  ctx.textBaseline = 'top'
  if (art.headline) y = drawCopy(ctx, art.headline, x, y, width, size, art.font, 700) + size * 0.17
  if (art.subtitle) drawCopy(ctx, art.subtitle, x, y, width, size * 0.45, art.font, 400)
  ctx.restore()
}

export function exportCanvas(canvas: HTMLCanvasElement, format: 'png' | 'jpeg'): Promise<Blob> {
  let output = canvas
  if (format === 'jpeg') {
    output = document.createElement('canvas')
    output.width = canvas.width
    output.height = canvas.height
    const context = output.getContext('2d')
    if (!context) return Promise.reject(new Error('Canvas export is unavailable.'))
    context.fillStyle = '#fff'
    context.fillRect(0, 0, output.width, output.height)
    context.drawImage(canvas, 0, 0)
  }
  return new Promise((resolve, reject) =>
    output.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode this image.'))),
      'image/' + format,
      0.94,
    ),
  )
}
