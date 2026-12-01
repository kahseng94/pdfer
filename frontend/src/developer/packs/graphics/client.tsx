import { runRemote, type Runner } from '../../types'

/** Browsers decode SVG as an image with external resources disabled. Send the raster to Pillow. */
async function raster(file: File, signal: AbortSignal) {
  if (!/\.svg$/i.test(file.name) && file.type !== 'image/svg+xml') return file
  const data = URL.createObjectURL(file)
  try {
    const source = new Image()
    source.src = data
    await source.decode()
    signal.throwIfAborted()
    const w = source.naturalWidth,
      h = source.naturalHeight
    if (w < 1 || h < 1 || w * h > 24000000 || Math.max(w, h) > 12000)
      throw new Error('Use an SVG with a valid size under 24 megapixels.')
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image rasterization is unavailable.')
    context.drawImage(source, 0, 0)
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not convert SVG.'))), 'image/png'),
    )
    return new File([blob], file.name.replace(/\.svg$/i, '') + '.png', { type: 'image/png' })
  } finally {
    URL.revokeObjectURL(data)
  }
}
export const runners: Record<string, Runner> = {}
for (const id of ['favicon-generator', 'app-icon-generator', 'sprite-sheet-generator']) {
  runners[id] = async (values, files, signal) => {
    const images: File[] = []
    for (const file of files) {
      signal.throwIfAborted()
      images.push(await raster(file, signal))
    }
    return runRemote(id, values, images, signal)
  }
}
