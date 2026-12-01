import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from '../lib/pdf'
import type { Redaction } from '../lib/documentTools'
import { findRedactionMatches, type RedactionMatch } from '../lib/pdfSearchRegions'
import { FIELD, ErrorMessage } from './ui'

export function RedactionSearch({ doc, onPage, onReview, onAdd }: {
  doc: PDFDocumentProxy; onPage: (page: number) => void; onReview: (areas: Redaction[]) => void; onAdd: (areas: Redaction[]) => void
}) {
  const [phrase, setPhrase] = useState('')
  const [outside, setOutside] = useState(0)
  const [hits, setHits] = useState<RedactionMatch[] | null>(null)
  const [selected, setSelected] = useState(new Set<string>())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  const available = hits?.filter((hit) => selected.has(hit.key)).flatMap((hit) => hit.areas) ?? []
  useEffect(() => () => pending.current?.abort(), [])
  function clear() { pending.current?.abort(); pending.current = null; setBusy(false); setHits(null); setOutside(0); setError(''); onReview([]) }
  async function find() {
    clear()
    const controller = new AbortController()
    pending.current = controller; setBusy(true)
    try {
      const { found, outside } = await findRedactionMatches(doc, phrase, controller.signal)
      if (controller.signal.aborted) return
      setOutside(outside); setHits(found); setSelected(new Set(found.map((m) => m.key))); onReview(found.flatMap((m) => m.areas))
      if (found.length) onPage(found[0].page)
    } catch (reason) { if (!controller.signal.aborted) setError((reason as Error).message) }
    finally { if (pending.current === controller) { pending.current = null; setBusy(false) } }
  }
  return <section className="space-y-2 rounded border border-zinc-300 p-3 text-sm dark:border-zinc-700">
    <div className="flex flex-wrap items-end gap-3"><label className="grow">Find text to redact<input className={`${FIELD} block w-full px-2 py-1`} value={phrase} maxLength={500} onChange={(e) => { clear(); setPhrase(e.target.value) }} /></label>
      <button type="button" disabled={!phrase.trim() || busy} onClick={() => void find()} className="text-rose-600 disabled:text-zinc-400">{busy ? 'Searching…' : 'Find matches'}</button></div>
    {error && <ErrorMessage>{error}</ErrorMessage>}
    {hits && <><p role="status">{hits.length} visible matches in searchable text. Review the outlined regions before adding them.</p>
      {outside > 0 && <p>{outside} additional matches have no visible text bounds. Rasterize every page to discard hidden text.</p>}
      <ul className="max-h-44 overflow-auto">{hits.map((hit) => <li key={hit.key} className="flex items-center gap-2 py-1"><input type="checkbox" aria-label={`Select match on page ${hit.page}: ${hit.snippet}`} checked={selected.has(hit.key)} onChange={() => {
        const next = new Set(selected)
        if (next.has(hit.key)) next.delete(hit.key); else next.add(hit.key)
        setSelected(next); onReview(hits.filter((entry) => next.has(entry.key)).flatMap((entry) => entry.areas))
      }} /><button type="button" className="text-left" onClick={() => onPage(hit.page)}>Page {hit.page} · {hit.snippet}</button></li>)}</ul>
      {hits.length > 0 && <button type="button" disabled={!available.length} className="text-rose-600" onClick={() => { onAdd(available); clear() }}>Mark {selected.size} selected matches</button>}
    </>}
  </section>
}
