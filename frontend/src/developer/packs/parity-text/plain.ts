import type { DevOutput, FormValues } from '../../types'

function lines(text: string) {
  const parts = text.split(/(\r\n|\n|\r)/)
  const rows = parts.filter((_s, i) => i % 2 === 0), ends = parts.filter((_s, i) => i % 2 === 1)
  const terminated = ends.length > 0 && rows.at(-1) === ''
  if (terminated || !text) rows.pop()
  return { rows, ends, terminated }
}
function unique(items: string[], fold: boolean) {
  const seen = new Set<string>()
  return items.filter(s => { const key = fold ? s.normalize('NFC').toLowerCase() : s; if (seen.has(key)) return false; seen.add(key); return true })
}
export function editLines(id: string, v: FormValues, text: string) {
  const data = lines(text), cleaner = id === 'text-cleaner', fold = v.case === 'Ignore case'
  let rows = data.rows
  if (id === 'trim-whitespace' || cleaner && v.trim === 'Yes') rows = rows.map(s => s.trim())
  if (id === 'remove-empty-lines' || cleaner && v.empty === 'Yes') rows = rows.filter(s => s.trim())
  if (id === 'remove-duplicate-lines' || cleaner && v.dedupe === 'Yes') rows = unique(rows, fold)
  if (id === 'sort-lines' || cleaner && v.order && v.order !== 'Keep order') {
    const collator = new Intl.Collator(undefined, { numeric: v.order === 'Natural', sensitivity: fold ? 'accent' : 'variant' })
    rows = [...rows].sort((a, b) => {
      const order = v.order === 'Length' ? Array.from(a).length - Array.from(b).length : collator.compare(a, b)
      return v.direction === 'Descending' ? -order : order
    })
  }
  return rows.map((s, i) => s + (i < rows.length - 1 || data.terminated ? data.ends[i] ?? '\n' : '')).join('')
}
export function extracts(id: string, text: string, duplicates: string) {
  let matches: string[]
  if (id === 'extract-urls') {
    matches = Array.from(text.matchAll(/\b(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>"'`]+/giu), m => {
      let s = m[0].replace(/[.,!?;:]+$/, '')
      for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']]) {
        let excess = Array.from(s).reduce((n, c) => n + Number(c === close) - Number(c === open), 0)
        while (excess > 0 && s.endsWith(close)) { s = s.slice(0, -1); excess-- }
      }
      return s.replace(/[.,!?;:]+$/, '')
    })
  } else if (id === 'extract-emails') {
    matches = [...text.matchAll(/[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu)].map(m => m[0])
  } else {
    matches = [...text.matchAll(/(?<![\p{L}\p{M}\p{N}_])#[\p{L}\p{M}\p{N}_]+/gu)].map(m => m[0])
  }
  return (duplicates === 'Unique only' ? unique(matches, id === 'extract-hashtags') : matches).join('\n')
}
export function stripMarkup(source: string) {
  // A template keeps URLs and elements inert while parsing character references and malformed markup.
  const template = document.createElement('template')
  template.innerHTML = source
  const ignored = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'TITLE', 'IFRAME', 'OBJECT'])
  const blocks = new Set('ADDRESS ARTICLE ASIDE BLOCKQUOTE DD DIV DL DT FIGCAPTION FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION TABLE TR UL'.split(' '))
  let result = ''
  function newline() { if (result && !result.endsWith('\n')) result += '\n' }
  function visit(node: Node) {
    if (node.nodeType === 3) { result += node.textContent ?? ''; return }
    if (node.nodeType !== 1) return
    const element = node as Element, tag = element.tagName.toUpperCase()
    if (ignored.has(tag)) return
    if (tag === 'BR') { result += '\n'; return }
    const block = blocks.has(tag)
    if (block) newline()
    if ((tag === 'TD' || tag === 'TH') && element.previousElementSibling) result += '\t'
    for (const child of element.childNodes) visit(child)
    if (block) newline()
  }
  for (const node of template.content.childNodes) visit(node)
  return result.trim()
}
function duration(words: number, speed: string) {
  const wpm = Number(speed)
  if (!Number.isFinite(wpm) || wpm <= 0 || wpm > 2000) throw new Error('Enter a speed greater than zero and up to 2,000 words per minute.')
  const seconds = Math.ceil(words * 60 / wpm)
  return Math.floor(seconds / 60) + ' min ' + seconds % 60 + ' sec'
}
export function counts(id: string, text: string, v: FormValues): DevOutput {
  let rows: (string | number)[][]
  if (id === 'line-counter') {
    const list = lines(text).rows
    let longest = 0, longestAt = 0, blanks = 0
    list.forEach((s, i) => { const n = Array.from(s).length; if (!s.trim()) blanks++; if (n > longest) { longest = n; longestAt = i } })
    rows = [['Lines', list.length], ['Blank lines', blanks], ['Nonblank lines', list.length - blanks], ['Longest line (characters)', longest], ['Longest line number', list.length ? longestAt + 1 : '—']]
  } else {
    const chars = Array.from(text).length, without = Array.from(text.replace(/\s/gu, '')).length
    const characterRows = [['Characters', chars], ['Characters excluding whitespace', without], ['UTF-8 bytes', new TextEncoder().encode(text).length]]
    if (id === 'character-counter') rows = characterRows
    else {
      const words = [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)].filter(s => s.isWordLike).length
      rows = [['Words', words], ['Reading time (' + v.reading + ' WPM)', duration(words, v.reading)], ['Speaking time (' + v.speaking + ' WPM)', duration(words, v.speaking)]]
      if (id === 'text-analyzer') {
        const paragraphs = text.trim().replace(/\r\n?/g, '\n').split(/\n[^\S\n]*\n+/).filter(p => p.trim())
        const sentences = paragraphs.reduce((n, p) => n + [...new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(p)].filter(s => s.segment.trim()).length, 0)
        rows.push(...characterRows, ['Sentences', sentences], ['Paragraphs', paragraphs.length], ['Lines', lines(text).rows.length])
      }
    }
  }
  return { columns: ['Measure', 'Value'], rows }
}
