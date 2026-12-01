import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  panels,
  previews,
  runners,
  runCatalog,
  runRemote,
  type DevOutput,
  type DevTool,
  type FormValues,
} from '../developer/types'
import { deliverToPanel, type ToolRequest } from '../workspace/delivery'
import { saveFile } from '../lib/api'
import { Button, ErrorMessage, FIELD } from './ui'

function Tree({ name, value, depth = 0 }: { name: string; value: unknown; depth?: number }) {
  const [open, setOpen] = useState(depth === 0)
  const [limit, setLimit] = useState(80)
  if (value === null || typeof value !== 'object')
    return (
      <div className="break-all font-mono text-sm">
        {name} · {JSON.stringify(value)}
      </div>
    )
  const entries = Object.entries(value)
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer">
        {name} · {Array.isArray(value) ? 'Array' : 'Object'} ({entries.length})
      </summary>
      {open && (
        <div className="ml-4 space-y-1 border-l pl-3">
          {entries.slice(0, limit).map(([key, child]) => (
            <Tree key={key} name={key} value={child} depth={depth + 1} />
          ))}
          {entries.length > limit && (
            <button type="button" onClick={() => setLimit((n) => n + 80)}>
              Show more
            </button>
          )}
        </div>
      )}
    </details>
  )
}

const renderPreviews = Object.fromEntries(
  Object.entries(previews).map(([id, Preview]) => [id, (output: DevOutput) => <Preview output={output} />]),
)
function Output({ output, name }: { output: DevOutput; name: string }) {
  const [copied, setCopied] = useState('')
  const [page, setPage] = useState(0)
  const picture = useRef<HTMLImageElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const element = picture.current ?? audio.current ?? video.current
    if (!element || !output.file) return
    const url = URL.createObjectURL(output.file)
    element.src = url
    return () => URL.revokeObjectURL(url)
  }, [output.file])
  const rows = output.rows ?? []
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / 80) - 1))
  return (
    <section className="space-y-3" aria-label="Tool result">
      {renderPreviews[name]?.(output)}
      {'tree' in output && <Tree name="Root" value={output.tree} />}
      {output.columns && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                {output.columns.map((c, i) => (
                  <th key={i} className="border-b p-2">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(current * 80, current * 80 + 80).map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td
                      key={j}
                      className="border-b border-zinc-200 p-2 break-words whitespace-pre-wrap dark:border-zinc-800"
                    >
                      {String(cell ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 80 && (
            <div className="flex justify-between gap-2 p-2">
              <button disabled={!current} onClick={() => setPage(current - 1)}>
                Previous
              </button>
              <span>
                {current * 80 + 1}–{Math.min(current * 80 + 80, rows.length)} of {rows.length}
              </span>
              <button disabled={(current + 1) * 80 >= rows.length} onClick={() => setPage(current + 1)}>
                Next
              </button>
            </div>
          )}
        </div>
      )}
      {(output.image || output.file?.type.startsWith('image/')) && (
        <img
          ref={picture}
          className="max-h-80 max-w-full object-contain"
          alt={name + ' result'}
          src={output.image}
        />
      )}
      {output.file?.type.startsWith('audio/') && (
        <audio ref={audio} controls aria-label={name + ' result'} className="w-full" />
      )}
      {output.file?.type.startsWith('video/') && (
        <video
          ref={video}
          controls
          playsInline
          aria-label={name + ' result'}
          className="max-h-96 max-w-full"
        />
      )}
      {output.text !== undefined && (
        <>
          <label className="block text-sm font-medium">
            Result
            <textarea
              className={FIELD + ' mt-1 block min-h-32 w-full p-3 font-mono text-sm'}
              readOnly
              value={output.text}
            />
          </label>
          <div className="flex flex-wrap gap-4 text-sm">
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(output.text!)
                  setCopied('Copied')
                } catch {
                  setCopied('Select the result to copy it.')
                }
              }}
            >
              Copy result
            </button>
            <button
              onClick={() =>
                saveFile(new File([output.text!], name + '.txt', { type: 'text/plain;charset=utf-8' }))
              }
            >
              Save text
            </button>
            <span role="status">{copied}</span>
          </div>
        </>
      )}
      {output.file && <Button onClick={() => saveFile(output.file!)}>Download {output.file.name}</Button>}
    </section>
  )
}

type Library = 'catalog' | 'developer'
function ToolForm({ tool, active, library }: { tool: DevTool; active: boolean; library: Library }) {
  const [values, setValues] = useState<FormValues>(() =>
    Object.fromEntries(tool.fields.map((f) => [f.key, f.default])),
  )
  const [selectedFiles, setSelectedFiles] = useState<Record<string, File[]>>({})
  const files = useMemo(() => tool.fields.flatMap((f) => selectedFiles[f.key] ?? []), [tool, selectedFiles])
  const [output, setOutput] = useState<DevOutput | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const pending = useRef<AbortController | null>(null)
  const cancel = useCallback(() => {
    pending.current?.abort()
    pending.current = null
  }, [])
  useEffect(() => cancel, [cancel])
  useEffect(() => {
    if (!active) pending.current?.abort()
  }, [active])
  const run = useCallback(async () => {
    cancel()
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setError('')
    try {
      const handler = runners[tool.id]
      const result = handler
        ? await handler(values, files, request.signal)
        : await (library === 'catalog' ? runCatalog : runRemote)(tool.id, values, files, request.signal)
      if (!request.signal.aborted) {
        setOutput(result)
        setRevision((n) => n + 1)
      }
    } catch (err) {
      if (!request.signal.aborted) setError((err as Error).message)
    } finally {
      if (pending.current === request) {
        pending.current = null
        setBusy(false)
      }
    }
  }, [cancel, files, tool, values, library])
  useEffect(() => {
    if (!active || !tool.live) return
    const first = window.setTimeout(() => void run(), 250)
    const timer = tool.refresh ? window.setInterval(() => void run(), tool.refresh * 1000) : undefined
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [tool, active, run])
  function clear() {
    cancel()
    setOutput(null)
    setError('')
    setBusy(false)
  }
  return (
    <div className="space-y-4">
      {tool.fields.map((f) => {
        const change = (value: string) => {
          clear()
          setValues((previous) => ({ ...previous, [f.key]: value }))
        }
        const css = FIELD + ' mt-1 block w-full px-3 py-2'
        return (
          <label key={f.key} className="block space-y-1 text-sm font-medium">
            {f.label}
            {f.kind === 'textarea' ? (
              <textarea
                aria-label={f.label}
                className={css + ' min-h-24 font-mono'}
                value={values[f.key]}
                spellCheck={false}
                onChange={(e) => change(e.target.value)}
              />
            ) : f.kind === 'select' ? (
              <select
                aria-label={f.label}
                className={css}
                value={values[f.key]}
                onChange={(e) => change(e.target.value)}
              >
                {f.options.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            ) : f.kind === 'file' || f.kind === 'files' || f.kind === 'directory' ? (
              <input
                aria-label={f.label}
                type="file"
                className={css}
                multiple={f.kind !== 'file'}
                {...(f.kind === 'directory' ? { webkitdirectory: '' } : {})}
                accept={f.accept || undefined}
                onChange={(e) => {
                  clear()
                  const selected = Array.from(e.target.files ?? [])
                  setSelectedFiles((previous) => ({ ...previous, [f.key]: selected }))
                }}
              />
            ) : (
              <input
                aria-label={f.label}
                className={css}
                type={f.kind}
                value={values[f.key]}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => change(e.target.value)}
              />
            )}
            {f.hint && <span className="block text-xs font-normal text-zinc-500">{f.hint}</span>}
          </label>
        )
      })}
      <div className="flex items-center gap-4">
        <Button disabled={busy} onClick={() => void run()}>
          {busy ? 'Working…' : tool.action}
        </Button>
        {busy && (
          <button className="text-sm" onClick={clear}>
            Cancel
          </button>
        )}
      </div>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {output && <Output key={revision} output={output} name={tool.id} />}
    </div>
  )
}

const renderPanels = Object.fromEntries(
  Object.entries(panels).map(([id, Component]) => [
    id,
    (active: boolean) => <Component key={id} active={active} />,
  ]),
)
export function DeveloperTool({
  active,
  library = 'developer',
  requested,
  onTool,
}: {
  active: boolean
  library?: Library
  requested?: ToolRequest
  onTool?: (library: Library, slug: string) => void
}) {
  const content = useRef<HTMLDivElement>(null)
  const [deliveryError, setDeliveryError] = useState('')
  const delivered = useRef<number | undefined>(undefined)
  const [tools, setTools] = useState<DevTool[] | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [group, setGroup] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(requested?.slug ?? '')
  useEffect(() => {
    if (!active || tools !== null) return
    const request = new AbortController()
    fetch('/api/' + library + '/tools', { signal: request.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error('Could not load the tools.')
        const result: DevTool[] = await r.json()
        if (!request.signal.aborted) setTools(result.sort((a, b) => a.name.localeCompare(b.name)))
      })
      .catch((err: Error) => {
        if (!request.signal.aborted) setError(err.message)
      })
    return () => request.abort()
  }, [active, attempt, tools, library])
  const visible = (tools ?? []).filter(
    (t) =>
      (!group || t.group === group) &&
      (t.name + ' ' + t.id).toLowerCase().includes(query.trim().toLowerCase()),
  )
  const tool = visible.find((t) => t.id === selected) ?? visible[0]
  const renderPanel = tool && renderPanels[tool.id]
  useEffect(() => {
    if (active && tool) onTool?.(library, tool.id)
  }, [active, tool, library, onTool])
  useEffect(() => {
    if (
      !active ||
      !requested?.file ||
      !content.current ||
      tool?.id !== requested.slug ||
      delivered.current === requested.sequence
    )
      return
    const controller = new AbortController()
    void deliverToPanel(content.current, requested.file, controller.signal)
      .then(() => {
        if (!controller.signal.aborted) delivered.current = requested.sequence
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setDeliveryError(reason.message)
      })
    return () => controller.abort()
  }, [tool?.id, requested, active])
  if (error)
    return (
      <>
        <ErrorMessage>{error}</ErrorMessage>
        <button
          onClick={() => {
            setError('')
            setAttempt((a) => a + 1)
          }}
        >
          Retry
        </button>
      </>
    )
  if (!tools) return <p role="status">Loading tools…</p>
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">
          Search tools
          <input
            type="search"
            className={FIELD + ' mt-1 block w-full'}
            aria-label="Search tools"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label className="text-sm font-medium">
          Category
          <select
            className={FIELD + ' mt-1 block w-full'}
            aria-label="Category"
            value={group}
            onChange={(e) => setGroup(e.target.value)}
          >
            <option value="">All categories</option>
            {Array.from(new Set(tools.map((t) => t.group)))
              .sort()
              .map((g) => (
                <option key={g}>{g}</option>
              ))}
          </select>
        </label>
      </div>
      {tool ? (
        <>
          <label className="block text-sm font-medium">
            {library === 'developer' ? 'Developer tool' : 'Tool'}
            <select
              className={FIELD + ' mt-1 block w-full'}
              aria-label={library === 'developer' ? 'Developer tool' : 'Tool'}
              value={tool.id}
              onChange={(e) => setSelected(e.target.value)}
            >
              {visible.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {tool.hint && <p className="text-sm text-zinc-600 dark:text-zinc-400">{tool.hint}</p>}
          {deliveryError && <ErrorMessage>{deliveryError}</ErrorMessage>}
          <div ref={content}>
            {renderPanel ? (
              renderPanel(active)
            ) : (
              <ToolForm key={tool.id} tool={tool} active={active} library={library} />
            )}
          </div>
        </>
      ) : (
        <p role="status">No matching tools.</p>
      )}
    </div>
  )
}
