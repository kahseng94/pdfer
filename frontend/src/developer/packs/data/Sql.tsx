import { useEffect, useRef, useState } from 'react'
import { runRemote, type DevOutput } from '../../types'
import { Button, FIELD } from '../../../components/ui'

export function Sql({ active }: { active: boolean }) {
  const [input, setInput] = useState('select id, name from users where active = true order by name;')
  const [dialect, setDialect] = useState('PostgreSQL')
  const [output, setOutput] = useState<(DevOutput & { tokens?: string[][] }) | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (!active) pending.current?.abort()
  }, [active])
  function clear() {
    pending.current?.abort()
    setOutput(null)
    setError('')
    setBusy(false)
  }
  async function format() {
    clear()
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    try {
      const result = await runRemote('sql-formatter', { input, dialect }, [], request.signal)
      if (!request.signal.aborted) setOutput(result)
    } catch (e) {
      if (!request.signal.aborted) setError((e as Error).message)
    } finally {
      if (pending.current === request) setBusy(false)
    }
  }
  return (
    <div className="space-y-3">
      <label className="block">
        SQL
        <textarea
          className={FIELD + ' block min-h-32 w-full font-mono'}
          value={input}
          onChange={(e) => {
            clear()
            setInput(e.target.value)
          }}
        />
      </label>
      <label>
        SQL dialect
        <select
          className={FIELD + ' block'}
          value={dialect}
          onChange={(e) => {
            clear()
            setDialect(e.target.value)
          }}
        >
          {['PostgreSQL', 'MySQL', 'SQLite', 'SQL Server'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <Button disabled={busy} onClick={() => void format()}>
        Format SQL
      </Button>
      {error && <p role="alert">{error}</p>}
      {output && (
        <>
          <pre className="overflow-x-auto rounded-lg border p-3" aria-label="Formatted SQL">
            {output.tokens?.map(([kind, value], i) => (
              <span
                key={i}
                className={
                  kind.includes('Keyword')
                    ? 'font-semibold text-blue-700 dark:text-blue-300'
                    : kind.includes('String')
                      ? 'text-green-700 dark:text-green-300'
                      : kind.includes('Comment')
                        ? 'italic text-zinc-500'
                        : ''
                }
              >
                {value}
              </span>
            ))}
          </pre>
          <button
            onClick={() => {
              void navigator.clipboard
                .writeText(output.text || '')
                .catch(() => setError('Select the formatted SQL to copy it.'))
            }}
          >
            Copy SQL
          </button>
        </>
      )}
    </div>
  )
}
