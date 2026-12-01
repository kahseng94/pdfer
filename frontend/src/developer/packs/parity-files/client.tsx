import type { Runner } from '../../types'
import { compareBytes, hexByte, hexOffset, readBytes } from './bytes'
import { Inspector } from './Inspector'

export const panels = { 'file-inspector': Inspector }
export const runners: Record<string, Runner> = {
  'file-compare': async (_values, files, signal) => {
    if (files.length !== 2) throw new Error('Choose both files to compare.')
    const [a, b] = files
    const { count, first } = await compareBytes(a, b, signal)
    const summary = [a.name + ' · ' + a.size.toLocaleString() + ' bytes', b.name + ' · ' + b.size.toLocaleString() + ' bytes']
    if (first === null) return { text: ['Identical · 0 differing bytes', ...summary].join('\n') }
    const start = Math.max(0, first - 8), end = Math.min(Math.max(a.size, b.size), first + 9)
    const [left, right] = await Promise.all([readBytes(a, start, end), readBytes(b, start, end)])
    return { text: [count.toLocaleString() + ' differing byte' + (count === 1 ? '' : 's'), 'First difference at ' + hexOffset(first) + ' (byte ' + first + ')', ...summary].join('\n'),
      columns: ['Offset', 'First file (hex)', 'Second file (hex)', 'Comparison'],
      rows: Array.from({ length: end - start }, (_, i) => [
        hexOffset(start + i), i < left.length ? hexByte(left[i]) : 'EOF',
        i < right.length ? hexByte(right[i]) : 'EOF', left[i] === right[i] ? 'Equal' : 'Different',
      ]) }
  },
}
