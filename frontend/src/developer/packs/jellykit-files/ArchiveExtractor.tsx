import { useEffect, useRef, useState } from 'react'
import { runCatalog } from '../../types'
import { saveFile } from '../../../lib/api'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'

type Entry = { id: number; name: string; kind: string; bytes: number; encrypted: boolean }

export function ArchiveExtractor({ active }: { active: boolean }) {
  const [file, setFile] = useState<File | null>(null)
  const [entries, setEntries] = useState<Entry[]>([])
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [password, setPassword] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (!active) pending.current?.abort()
  }, [active])

  async function request(next: File, ids?: number[]) {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await runCatalog(
        'zip-tool',
        {
          operation: ids ? 'Extract selection' : 'Browse',
          selection: ids?.join(',') ?? '',
          password,
        },
        [next],
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (ids) {
        if (!result.file) throw new Error('The archive did not return an output file.')
        saveFile(result.file)
      } else {
        setEntries(
          (result.rows ?? []).map(([id, name, kind, bytes, , , encrypted]) => ({
            id: Number(id),
            name: String(name),
            kind: String(kind),
            bytes: Number(bytes),
            encrypted: encrypted === 'Yes',
          })),
        )
        setMessage(result.text ?? '')
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError((reason as Error).message)
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setBusy(false)
      }
    }
  }
  const visible = entries.filter((entry) => entry.name.toLowerCase().includes(query.trim().toLowerCase()))
  const pages = Math.ceil(visible.length / 50)
  function toggle(id: number) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  return (
    <div className="space-y-4">
      <label className="block text-sm">
        ZIP archive
        <input
          type="file"
          accept=".zip,application/zip"
          className={FIELD + ' mt-1 block w-full'}
          onChange={(event) => {
            pending.current?.abort()
            const next = event.target.files?.[0] ?? null
            setFile(next)
            setSelected(new Set())
            setPage(0)
            setEntries([])
            setMessage('')
            setError('')
            setQuery('')
            setPassword('')
            if (next) void request(next)
          }}
        />
      </label>
      {busy && !entries.length && <p role="status">Reading archive…</p>}
      {file && !busy && !entries.length && !message && (
        <button onClick={() => void request(file)}>Read archive again</button>
      )}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {entries.length > 0 && (
        <>
          <label className="block text-sm">
            Find a path
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setPage(0)
                setQuery(e.target.value)
              }}
              className={FIELD + ' block w-full'}
            />
          </label>
          <div className="flex flex-wrap gap-3 text-sm">
            <button
              onClick={() =>
                setSelected(
                  (current) =>
                    new Set([...current, ...visible.filter((e) => e.kind === 'File').map((e) => e.id)]),
                )
              }
            >
              Select visible files
            </button>
            <button onClick={() => setSelected(new Set())}>Clear selection</button>
            <span>{selected.size} selected</span>
          </div>
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-700">
            {visible.slice(page * 50, (page + 1) * 50).map((entry) => (
              <li key={entry.id} className="py-1">
                <label className="flex items-baseline gap-2">
                  <input
                    type="checkbox"
                    disabled={entry.kind !== 'File' || busy}
                    checked={selected.has(entry.id)}
                    onChange={() => toggle(entry.id)}
                  />
                  <span className="break-all">{entry.name}</span>
                  <span className="ml-auto shrink-0 text-xs">
                    {entry.kind === 'File' ? entry.bytes.toLocaleString() + ' B' : entry.kind}
                    {entry.encrypted ? ' · encrypted' : ''}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="flex justify-between">
              <button disabled={!page} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              <span>
                {page + 1} / {pages}
              </span>
              <button disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>
                Next
              </button>
            </div>
          )}
          {entries.some((e) => e.encrypted) && (
            <label className="block text-sm">
              Archive password
              <input
                type="password"
                className={FIELD + ' block'}
                autoComplete="off"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          )}
          <Button
            disabled={!file || !selected.size || busy}
            onClick={() => {
              if (file)
                void request(
                  file,
                  [...selected].sort((a, b) => a - b),
                )
            }}
          >
            {busy ? 'Reading archive…' : 'Download selected files'}
          </Button>
        </>
      )}
    </div>
  )
}
