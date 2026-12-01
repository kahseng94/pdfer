import { useCallback, useEffect, useRef, useState } from 'react'
import type { useWorkspace } from './useWorkspace'
import { FIELD } from '../components/ui'
import { listProjects, deleteProject } from '../lib/projects'

import { accepts, changePreferences, discover, filters, type Entry, type Preferences } from './discovery'
import { clearRecent, listRecent, reopen, type RecentFile } from './recentFiles'

type Model = ReturnType<typeof useWorkspace>
type Open = (entry: Entry, file?: File) => void
function toggle(key: string) {
  changePreferences((p) => ({
    ...p,
    favorites: p.favorites.includes(key) ? p.favorites.filter((x) => x !== key) : [...p.favorites, key],
  }))
}
export function Star({ entry, prefs }: { entry: Entry; prefs: Preferences }) {
  const selected = prefs.favorites.includes(entry.key)
  return (
    <button
      className="tool-star"
      aria-pressed={selected}
      aria-label={(selected ? 'Unpin ' : 'Pin ') + entry.title}
      title={selected ? 'Unpin tool' : 'Pin tool'}
      onClick={() => toggle(entry.key)}
    >
      <span aria-hidden="true">{selected ? '★' : '☆'}</span>
    </button>
  )
}
function EntryList({
  entries,
  prefs,
  open,
  file,
}: {
  entries: Entry[]
  prefs: Preferences
  open: Open
  file?: File
}) {
  return (
    <ul className="discovery-list">
      {entries.map((entry) => (
        <li key={entry.key}>
          <button className="tool-link" onClick={() => open(entry, file)}>
            <strong>{entry.title}</strong>
            <small>{entry.group}</small>
          </button>
          <Star entry={entry} prefs={prefs} />
        </li>
      ))}
    </ul>
  )
}
export function SearchDialog({ model, open, close }: { model: Model; open: Open; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null),
    field = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(''),
    [type, setType] = useState(''),
    [order, setOrder] = useState('Recent'),
    [limit, setLimit] = useState(40)
  const matches = discover(model.entries, query, type, order, model.prefs.history)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    field.current?.focus()
    return () => dialog.close()
  }, [])
  const choose: Open = (entry) => {
    close()
    open(entry)
  }
  return (
    <dialog
      className="tool-dialog"
      ref={ref}
      aria-labelledby="search-title"
      onKeyDownCapture={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
      }}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        className="tool-dialog-body"
        onKeyDown={(e) => {
          if (!['ArrowDown', 'ArrowUp'].includes(e.key) || e.target instanceof HTMLSelectElement) return
          const buttons = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('.tool-link') ?? [])
          if (!buttons.length) return
          const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
          e.preventDefault()
          buttons[(current + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus()
        }}
      >
        <div className="desk-heading">
          <h2 id="search-title">Find a tool</h2>
          <button onClick={close} aria-label="Close tool search">
            Close
          </button>
        </div>
        <input
          className={FIELD + ' w-full'}
          ref={field}
          type="search"
          placeholder="Search all tools"
          aria-label="Search all tools"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setLimit(40)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && matches[0]) {
              e.preventDefault()
              choose(matches[0])
            }
          }}
        />
        <div className="discovery-filters">
          <label>
            Input type{' '}
            <select
              className={FIELD}
              value={type}
              onChange={(e) => {
                setType(e.target.value)
                setLimit(40)
              }}
            >
              <option value="">All inputs</option>
              {Object.keys(filters).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Sort{' '}
            <select className={FIELD} value={order} onChange={(e) => setOrder(e.target.value)}>
              {['Recent', 'Popular', 'Alphabetical'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </div>
        {model.errors.length > 0 && (
          <p role="status">
            {model.errors.join(' and ')} could not load. <button onClick={model.retry}>Retry</button>
          </p>
        )}
        <p role="status">{matches.length} matching tools</p>
        <EntryList entries={matches.slice(0, limit)} prefs={model.prefs} open={choose} />
        {matches.length > limit && (
          <button className="desk-button" onClick={() => setLimit((n) => n + 60)}>
            Show more tools
          </button>
        )}
      </div>
    </dialog>
  )
}
function webStorage() {
  return [localStorage, sessionStorage].flatMap((storage) =>
    Object.keys(storage)
      .filter((k) => /^pdfer[.-]/.test(k))
      .map((k) => ({ storage, key: k, bytes: new Blob([k, storage.getItem(k) ?? '']).size })),
  )
}
function sizes(bytes: number) {
  return bytes < 1024
    ? bytes + ' B'
    : bytes < 1048576
      ? (bytes / 1024).toFixed(1) + ' KB'
      : (bytes / 1048576).toFixed(1) + ' MB'
}
async function signatureUsage(): Promise<{ count: number; bytes: number }> {
  const r = await fetch('/api/workspace/signatures/usage', { cache: 'no-store' })
  if (!r.ok) throw new Error('Could not read the signature library.')
  return r.json()
}
async function clearSignatures() {
  const r = await fetch('/api/workspace/signatures', {
    method: 'DELETE',
    headers: { 'x-pdfer-confirm': 'erase-local-data' },
  })
  if (!r.ok) throw new Error('Could not clear saved signatures.')
}
async function programCaches() {
  return 'caches' in window ? (await caches.keys()).filter((name) => name.startsWith('pdfer-static-')) : []
}
async function programSize() {
  let bytes = 0
  for (const name of await programCaches()) {
    const cache = await caches.open(name)
    for (const key of await cache.keys()) {
      const response = await cache.match(key)
      if (!response) continue
      const size = response.headers.get('Content-Length')
      bytes += size === null ? (await response.blob()).size : Number(size) || 0
    }
  }
  return bytes
}
function Settings({ prefs, recents }: { prefs: Preferences; recents: RecentFile[] }) {
  const [opened, setOpened] = useState(false),
    [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(''),
    [rows, setRows] = useState<[string, string][]>([])
  useEffect(() => {
    if (!opened) return
    let current = true
    void Promise.allSettled([listProjects(), signatureUsage(), programSize()]).then(
      ([projects, signatures, program]) => {
        if (!current) return
        setRows([
          ['Cached program files', program.status === 'fulfilled' ? sizes(program.value) : 'Unavailable'],
          ['Preferences, drafts and history', sizes(webStorage().reduce((a, r) => a + r.bytes, 0))],
          [
            'Recent files',
            sizes(recents.reduce((a, r) => a + r.copyBytes + new Blob([JSON.stringify(r)]).size, 0)),
          ],
          [
            'Saved projects',
            projects.status === 'fulfilled'
              ? sizes(projects.value.reduce((a, p) => a + p.size, 0))
              : 'Unavailable',
          ],
          [
            'Signature library',
            signatures.status === 'fulfilled'
              ? sizes(signatures.value.bytes) + ' · ' + signatures.value.count + ' saved'
              : 'Unavailable',
          ],
        ])
      },
    )
    return () => {
      current = false
    }
  }, [opened, prefs, recents])
  async function erase() {
    setBusy(true)
    setStatus('')
    try {
      const projects = await listProjects()
      await Promise.all([...projects.map((p) => deleteProject(p.id)), clearSignatures(), clearRecent()])
      await Promise.all((await programCaches()).map((name) => caches.delete(name)))
      for (const item of webStorage()) item.storage.removeItem(item.key)
      window.location.reload()
    } catch (err) {
      setStatus('Could not finish clearing storage. ' + (err as Error).message)
      setBusy(false)
    }
  }
  return (
    <details className="desk-section" onToggle={(e) => setOpened(e.currentTarget.open)}>
      <summary>Settings and local storage</summary>
      {opened && (
        <div className="space-y-4 pt-3">
          <label>
            Appearance{' '}
            <select
              className={FIELD}
              value={prefs.theme}
              onChange={(e) =>
                changePreferences((p) => ({ ...p, theme: e.target.value as Preferences['theme'] }))
              }
            >
              {['System', 'Light', 'Dark'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <input
              type="checkbox"
              checked={prefs.retain}
              onChange={async (e) => {
                const retain = e.target.checked
                changePreferences((p) => ({ ...p, retain }))
                if (!retain)
                  try {
                    await clearRecent(true)
                  } catch (error) {
                    setStatus((error as Error).message)
                  }
              }}
            />{' '}
            Keep a local copy for reopening files up to 25 MB each (100 MB total)
          </label>
          <dl className="storage-rows">
            {rows.map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {confirm ? (
            <div role="group" aria-label="Confirm clearing local data">
              <p>
                Erase saved projects, signatures, retained files, drafts, preferences, cached program files
                and tool history on this device?
              </p>
              <button className="desk-button" disabled={busy} onClick={() => void erase()}>
                {busy ? 'Clearing…' : 'Erase all local data'}
              </button>{' '}
              <button disabled={busy} onClick={() => setConfirm(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button onClick={() => setConfirm(true)}>Clear local data…</button>
          )}
          {status && <p role="alert">{status}</p>}
        </div>
      )}
    </details>
  )
}
export function Home({
  active,
  model,
  open,
  search,
}: {
  active: boolean
  model: Model
  open: Open
  search: () => void
}) {
  const [recents, setRecents] = useState<RecentFile[]>([]),
    [incoming, setIncoming] = useState<File | null>(null),
    [more, setMore] = useState(false)
  const [status, setStatus] = useState(''),
    [expected, setExpected] = useState<RecentFile | null>(null)
  const upload = useRef<HTMLInputElement>(null)
  const pick = useCallback((file: File | undefined) => {
    if (file) {
      setIncoming(file)
      setMore(false)
      setStatus('')
    }
  }, [])
  useEffect(() => {
    if (!active) return
    let mounted = true
    const update = () =>
      void listRecent()
        .then((r) => {
          if (mounted) setRecents(r)
        })
        .catch(() => {
          if (mounted) setStatus('Recent-file storage is unavailable.')
        })
    update()
    window.addEventListener('pdfer-recent', update)
    const drag = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    }
    const drop = (e: DragEvent) => {
      if (e.dataTransfer?.files.length) {
        e.preventDefault()
        pick(e.dataTransfer.files[0])
      }
    }
    const paste = (e: ClipboardEvent) => {
      if ((e.target as Element | null)?.closest('input,textarea,[contenteditable=true],dialog')) return
      const file = e.clipboardData?.files[0],
        value = e.clipboardData?.getData('text/plain')
      if (file || value) {
        e.preventDefault()
        pick(file ?? new File([value!], 'Clipboard.txt', { type: 'text/plain' }))
      }
    }
    window.addEventListener('dragover', drag)
    window.addEventListener('drop', drop)
    window.addEventListener('paste', paste)
    return () => {
      mounted = false
      window.removeEventListener('pdfer-recent', update)
      window.removeEventListener('dragover', drag)
      window.removeEventListener('drop', drop)
      window.removeEventListener('paste', paste)
    }
  }, [active, pick])
  const lookup = new Map(model.entries.map((e) => [e.key, e]))
  const selected = (keys: string[]) => keys.map((k) => lookup.get(k)).filter((v): v is Entry => !!v)
  const textFile =
    incoming &&
    (/^text\//.test(incoming.type) || /\.(txt|md|json|csv|tsv|xml|html|log)$/i.test(incoming.name))
  const suggested = incoming
    ? model.entries
        .filter((e) => accepts(incoming, e) || (textFile && e.text))
        .sort((a, b) => {
          const rank = (e: Entry) =>
            e.accepts.some((x) => x !== '*') && accepts(incoming, e) ? 0 : e.text && textFile ? 1 : 2
          return rank(a) - rank(b) || a.title.localeCompare(b.title)
        })
    : []
  async function recent(row: RecentFile) {
    try {
      const file = await reopen(row.id)
      if (file) {
        const entry = await model.resolve(row.tool)
        if (entry) open(entry, file)
        else pick(file)
      } else {
        setExpected(row)
        upload.current?.click()
      }
    } catch (err) {
      setStatus((err as Error).message)
    }
  }
  return (
    <div className="desk-home" data-active={active}>
      <div className="desk-drop">
        <div>
          <h2>Open a file</h2>
          <p>Drop a file or paste from the clipboard to find tools that can open it.</p>
        </div>
        <button
          className="desk-button"
          onClick={() => {
            setExpected(null)
            upload.current?.click()
          }}
        >
          Choose a file
        </button>
        <input
          ref={upload}
          hidden
          type="file"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            const entry = expected && lookup.get(expected.tool)
            if (file && entry && file.name === expected.name) open(entry, file)
            else pick(file)
            setExpected(null)
          }}
        />
      </div>
      {incoming && (
        <section className="desk-section">
          <div className="desk-heading">
            <h2>Open {incoming.name} with</h2>
            <button onClick={() => setIncoming(null)}>Dismiss</button>
          </div>
          <EntryList
            entries={suggested.slice(0, more ? undefined : 8)}
            prefs={model.prefs}
            open={open}
            file={incoming}
          />
          {suggested.length === 0 && <p>No matching tools found.</p>}
          {suggested.length > 8 && !more && (
            <button onClick={() => setMore(true)}>Show all {suggested.length} matches</button>
          )}
        </section>
      )}
      <section className="desk-section">
        <div className="desk-heading">
          <h2>Pinned tools</h2>
          <button onClick={search}>Browse all tools</button>
        </div>
        {model.prefs.favorites.length ? (
          <EntryList entries={selected(model.prefs.favorites)} prefs={model.prefs} open={open} />
        ) : (
          <p>Use the star beside a tool to pin it here.</p>
        )}
      </section>
      <section className="desk-section">
        <div className="desk-heading">
          <h2>Recent files</h2>
          {recents.length > 0 && (
            <button onClick={() => void clearRecent().catch((e) => setStatus(e.message))}>Clear files</button>
          )}
        </div>
        {recents.length ? (
          <ul className="desk-files">
            {recents.map((r) => (
              <li key={r.id}>
                <button onClick={() => void recent(r)}>
                  {r.thumbnail ? (
                    <img src={r.thumbnail} alt="" />
                  ) : (
                    <span className="file-type">{r.name.split('.').pop()?.slice(0, 5).toUpperCase()}</span>
                  )}
                  <span>
                    <strong>{r.name}</strong>
                    <small>
                      {sizes(r.size)} · {r.copyBytes ? 'Open saved copy' : 'Choose original'}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>Opened files will appear here.</p>
        )}
      </section>
      <section className="desk-section">
        <div className="desk-heading">
          <h2>Recently used tools</h2>
          {model.prefs.history.length > 0 && (
            <button onClick={() => changePreferences((p) => ({ ...p, history: [] }))}>Clear history</button>
          )}
        </div>
        {model.prefs.history.length ? (
          <EntryList
            entries={selected(model.prefs.history.map((x) => x.key))}
            prefs={model.prefs}
            open={open}
          />
        ) : (
          <p>Your tool history is empty.</p>
        )}
      </section>
      <Settings prefs={model.prefs} recents={recents} />
      {status && <p role="status">{status}</p>}
    </div>
  )
}
