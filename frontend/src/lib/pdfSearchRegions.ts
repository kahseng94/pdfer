import { TextLayer } from 'pdfjs-dist'
import type { Redaction } from './documentTools'
import type { PDFDocumentProxy } from './pdf'
import { extractPdfText, matchKey, runHighlights, searchText } from './pdfText'

export type RedactionMatch = { key: string; page: number; snippet: string; areas: Redaction[] }

/** Use actual shaped text-span ranges. Equal subdivisions of a PDF run fail on proportional fonts. */
export async function findRedactionMatches(doc: PDFDocumentProxy, phrase: string, signal: AbortSignal): Promise<{ found: RedactionMatch[]; outside: number }> {
  const pages = await extractPdfText(doc, { signal })
  const { matches, limited } = searchText(pages, phrase, { matchCase: false, wholeWord: false })
  if (limited || matches.length > 2000) throw new Error('More than 2000 matches. Use a longer phrase.')
  const results = new Map<string, RedactionMatch>()
  const grouped = new Map<number, typeof matches>()
  for (const match of matches) {
    const group = grouped.get(match.page)
    if (group) group.push(match)
    else grouped.set(match.page, [match])
  }
  for (const [number, hits] of grouped) {
    signal.throwIfAborted()
    const source = await doc.getPage(number)
    const page = pages[number - 1]
    const viewport = source.getViewport({ scale: 1 })
    const host = document.createElement('div')
    host.setAttribute('aria-hidden', 'true')
    Object.assign(host.style, { position: 'fixed', left: '0', top: '0', visibility: 'hidden', pointerEvents: 'none', width: `${viewport.width}px`, height: `${viewport.height}px` })
    const overlay = document.createElement('div')
    overlay.className = 'pdf-search-text-layer'
    overlay.style.setProperty('--total-scale-factor', String(source.userUnit))
    host.append(overlay); document.body.append(host)
    const layer = new TextLayer({ textContentSource: page.content, container: overlay, viewport })
    const cancel = () => layer.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      overlay.style.width = `${viewport.rotation % 180 ? viewport.height : viewport.width}px`
      overlay.style.height = `${viewport.rotation % 180 ? viewport.width : viewport.height}px`
      await layer.render()
      signal.throwIfAborted()
      const origin = host.getBoundingClientRect()
      for (const hit of hits) {
        const key = matchKey(hit)
        results.set(key, { key, page: number, snippet: page.text.slice(Math.max(0, hit.start - 22), hit.end + 22).replace(/\s+/g, ' '), areas: [] })
      }
      for (const run of page.runs) {
        const node = layer.textDivs[run.item]?.firstChild
        if (!node || node.nodeType !== Node.TEXT_NODE) continue
        for (const hit of runHighlights(run, hits)) {
          const range = document.createRange()
          range.setStart(node, hit.start); range.setEnd(node, hit.end)
          for (const box of Array.from(range.getClientRects())) {
            if (!box.width || !box.height) continue
            const pad = Math.min(4, Math.max(1, Math.min(box.width, box.height) * 0.15))
            const x = Math.max(0, box.left - origin.left - pad), y = Math.max(0, box.top - origin.top - pad)
            const right = Math.min(viewport.width, box.right - origin.left + pad), bottom = Math.min(viewport.height, box.bottom - origin.top + pad)
            if (right - x >= 1 && bottom - y >= 1) results.get(matchKey(hit.match))!.areas.push({ id: crypto.randomUUID(), page: number, x, y, width: right - x, height: bottom - y })
          }
        }
      }
    } finally {
      signal.removeEventListener('abort', cancel)
      layer.cancel(); host.remove()
    }
  }
  const found = [...results.values()].filter((match) => match.areas.length)
  return { found, outside: results.size - found.length }
}
