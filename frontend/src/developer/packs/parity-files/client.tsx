import { useEffect, useRef, useState } from 'react'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'
import type { Runner } from '../../types'
import { compareBytes, fileType, findBytes, hexByte, hexOffset, hexString, needleBytes, readBytes, readOffset } from './bytes'

const PAGE = 16 * 16
const inputClass = FIELD + ' block px-2 py-1'
function Inspector({ active }: { active: boolean }) {
  const [file, setFile] = useState<File | null>(null)
  const [info, setInfo] = useState<string[]>([])
  const [bytes, setBytes] = useState(new Uint8Array())
  const [page, setPage] = useState(0)
  const [offset, setOffset] = useState('')
  const [search, setSearch] = useState('')
  const [mode, setMode] = useState('Text')
  const [found, setFound] = useState<{ at: number; length: number } | null>(null)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const job = useRef<AbortController | null>(null)
  function resetSearch() { job.current?.abort(); setFound(null); setStatus(''); setError('') }
  useEffect(() => {
    if (!file || !active) return
    let live = true
    readBytes(file, 0, 8192).then(head => {
      if (live) setInfo([...fileType(head, file.size <= head.length), hexString(head.slice(0, 32))])
    }).catch(e => { if (live) setError(e.message) })
    return () => { live = false; job.current?.abort() }
  }, [file, active])
  useEffect(() => {
    if (!file || !active) return
    let live = true
    readBytes(file, page, page + PAGE).then(data => { if (live) setBytes(data) })
      .catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [file, page, active])
  function selectOffset(at: number) { setPage(Math.floor(at / PAGE) * PAGE); setOffset(String(at)) }
  async function find() {
    if (!file) return
    job.current?.abort()
    const task = new AbortController()
    job.current = task
    setError(''); setStatus('Searching…')
    try {
      const needle = needleBytes(search, mode)
      const start = found ? found.at + 1 : 0
      let at = await findBytes(file, needle, start, file.size, task.signal)
      if (at < 0 && start) at = await findBytes(file, needle, 0, Math.min(file.size, start + needle.length - 1), task.signal)
      task.signal.throwIfAborted()
      if (at < 0) { setFound(null); setStatus('No match in this file.'); return }
      setFound({ at, length: needle.length }); selectOffset(at)
      setStatus('Match at ' + hexOffset(at) + ' (byte ' + at.toLocaleString() + ').')
    } catch (e) { if (!task.signal.aborted) { setStatus(''); setError((e as Error).message) } }
  }
  return <div className="space-y-4">
    <label className="block">File to inspect<input className={inputClass} type="file" onChange={e => {
      resetSearch(); setPage(0); setOffset(''); setBytes(new Uint8Array()); setInfo([]); setFile(e.target.files?.[0] ?? null)
    }} /></label>
    {file && <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 break-all text-sm">
        {[
          ['Name', file.name], ['Size', file.size.toLocaleString() + ' bytes'], ['Modified', new Date(file.lastModified).toLocaleString()],
          ['Declared MIME type', file.type || 'Unspecified'], ['Detected type', info[0]], ['Detected MIME type', info[1]],
          ['Evidence', info[2]], ['Leading bytes', info[3] || '—'],
        ].map(([k, value]) => <div className="contents" key={k}><dt className="font-medium">{k}</dt><dd>{value}</dd></div>)}
      </dl>
      <div className="flex flex-wrap items-end gap-2">
        <label>Search as<select className={inputClass} value={mode} onChange={e => { resetSearch(); setMode(e.target.value) }}><option>Text</option><option>Hex bytes</option></select></label>
        <label>Find in entire file<input className={inputClass} value={search} onChange={e => { resetSearch(); setSearch(e.target.value) }} onKeyDown={e => { if (e.key === 'Enter') void find() }} /></label>
        <Button className="w-auto" disabled={!search} onClick={() => void find()}>Find next</Button>
        <label>Go to byte<input className={inputClass} placeholder="0x10 or 16" value={offset} onChange={e => setOffset(e.target.value)} /></label>
        <Button className="w-auto" onClick={() => { try { const at = readOffset(offset, file.size); resetSearch(); selectOffset(at); setFound({ at, length: 1 }) } catch (e) { setError((e as Error).message) } }}>Go</Button>
      </div>
      <p role="status" className="text-sm">{status}</p>
      <div className="overflow-x-auto rounded border p-2"><table className="whitespace-pre text-left font-mono text-xs"><thead><tr><th className="pr-4">Offset</th><th className="pr-4">Hexadecimal bytes</th><th>ASCII</th></tr></thead>
        <tbody>{Array.from({ length: Math.ceil(bytes.length / 16) }, (_, i) => {
          const start = i * 16, row = bytes.subarray(start, start + 16)
          return <tr key={start}><td className="pr-4">{hexOffset(page + start)}</td><td className="pr-4">{Array.from(row, (n, j) => {
            const at = page + start + j
            return <span key={j}>{found && at >= found.at && at < found.at + found.length ? <mark>{hexByte(n)}</mark> : hexByte(n)} </span>
          })}</td><td>{Array.from(row, n => n >= 32 && n < 127 ? String.fromCharCode(n) : '·').join('')}</td></tr>
        })}</tbody></table></div>
      <div className="flex items-center gap-3 text-sm"><button disabled={page === 0} onClick={() => setPage(p => Math.max(0, p - PAGE))}>Previous</button>
        <span>{file.size ? 'Bytes ' + page.toLocaleString() + '–' + (Math.min(file.size, page + PAGE) - 1).toLocaleString() : 'Empty file'}</span>
        <button disabled={page + PAGE >= file.size} onClick={() => setPage(p => p + PAGE)}>Next</button></div>
    </>}
    {error && <ErrorMessage>{error}</ErrorMessage>}
  </div>
}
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
