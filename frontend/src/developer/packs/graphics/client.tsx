import { runRemote, type Runner } from '../../types'

import { rasterSvg } from '../../../lib/rasterSvg'

export const runners: Record<string, Runner> = {}
for (const id of ['favicon-generator', 'app-icon-generator', 'sprite-sheet-generator']) {
  runners[id] = async (values, files, signal) => {
    const images: File[] = []
    for (const file of files) {
      signal.throwIfAborted()
      images.push(await rasterSvg(file, signal))
    }
    return runRemote(id, values, images, signal)
  }
}
