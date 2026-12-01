import type { Runner } from '../../types'
import { decodeText } from '../../../lib/markdown'

export const runners: Record<string, Runner> = {
  'markdown-formatter': async (v, files, signal) => {
    const width = Number(v.width)
    if (!Number.isInteger(width) || width < 20 || width > 240)
      throw new Error('Use a wrap width from 20 to 240 columns.')
    const [{ format }, markdown] = await Promise.all([
      import('prettier/standalone'),
      import('prettier/plugins/markdown'),
    ])
    signal.throwIfAborted()
    const file = files[0]
    if (file && file.size > 8 * 1024 * 1024) throw new Error('Choose a Markdown file of up to 8 MiB.')
    const source = file ? decodeText(await file.arrayBuffer()).text : v.input
    if (source.includes('\0')) throw new Error('Choose a Markdown text document.')
    signal.throwIfAborted()
    const text = await format(source, {
      parser: 'markdown',
      plugins: [markdown],
      tabWidth: v.bullets === '4 spaces' ? 4 : 2,
      printWidth: width,
      proseWrap: v.wrap === 'Preserve' ? 'preserve' : v.wrap === 'Wrap' ? 'always' : 'never',
    })
    signal.throwIfAborted()
    return { text }
  },
}
