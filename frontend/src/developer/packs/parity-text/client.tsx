import { MarkdownTool } from '../../../components/MarkdownTool'
import { decodeText } from '../../../lib/markdown'
import type { Runner } from '../../types'
import { counts, editLines, extracts, stripMarkup } from './plain'

export const panels = {
  'markdown-editor': ({ active }: { active: boolean }) => <MarkdownTool active={active} catalogMode="split" />,
  'markdown-preview': ({ active }: { active: boolean }) => <MarkdownTool active={active} catalogMode="preview" />,
}
export const runners: Record<string, Runner> = {}
for (const id of ['text-cleaner', 'text-analyzer', 'character-counter', 'reading-time', 'remove-duplicate-lines', 'sort-lines', 'remove-empty-lines', 'extract-urls', 'extract-emails', 'extract-hashtags', 'trim-whitespace', 'strip-html-tags', 'line-counter']) {
  runners[id] = async (v, files, signal) => {
    const file = files[0]
    if (file && file.size > 8 * 1024 * 1024) throw new Error('Choose a text file of up to 8 MiB.')
    const text = file ? decodeText(await file.arrayBuffer()).text : v.input
    signal.throwIfAborted()
    if (id === 'strip-html-tags') return { text: stripMarkup(text) }
    if (id.startsWith('extract-')) return { text: extracts(id, text, v.duplicates) }
    if (['text-analyzer', 'character-counter', 'reading-time', 'line-counter'].includes(id)) return counts(id, text, v)
    return { text: editLines(id, v, text) }
  }
}
