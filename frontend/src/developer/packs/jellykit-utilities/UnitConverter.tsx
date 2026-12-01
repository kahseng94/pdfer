import { useEffect, useState } from 'react'
import { runCatalog, type DevOutput, type DevTool } from '../../types'
import { FIELD } from '../../../components/ui'

export function UnitConverter({ active }: { active: boolean }) {
  const [choices, setChoices] = useState<string[]>([]),
    [group, setGroup] = useState('Length'),
    [source, setSource] = useState('m'),
    [target, setTarget] = useState('ft'),
    [value, setValue] = useState('1')
  const [answer, setAnswer] = useState<DevOutput | null>(null),
    [problem, setProblem] = useState(''),
    [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!active || choices.length) return
    const req = new AbortController()
    fetch('/api/catalog/tools', { signal: req.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error('Could not load units.')
        const tools: DevTool[] = await r.json()
        const units = tools
          .find((t) => t.id === 'unit-converter')
          ?.fields.find((f) => f.key === 'from')?.options
        if (!units?.length) throw new Error('Unit definitions are unavailable.')
        if (!req.signal.aborted) setChoices(units)
      })
      .catch((e) => {
        if (!req.signal.aborted) setProblem(e.message)
      })
    return () => req.abort()
  }, [active, choices.length, retry])
  useEffect(() => {
    if (!active || !choices.length) return
    const req = new AbortController()
    const timeout = setTimeout(() => {
      runCatalog(
        'unit-converter',
        { value, from: group + ' · ' + source, to: group + ' · ' + target },
        [],
        req.signal,
      )
        .then((r) => {
          if (!req.signal.aborted) {
            setAnswer(r)
            setProblem('')
          }
        })
        .catch((e) => {
          if (!req.signal.aborted) {
            setAnswer(null)
            setProblem(e.message)
          }
        })
    }, 120)
    return () => {
      clearTimeout(timeout)
      req.abort()
    }
  }, [active, choices, group, source, target, value])
  const groups = Array.from(new Set(choices.map((u) => u.split(' · ')[0])))
  const options = (g: string) => choices.filter((u) => u.startsWith(g + ' · ')).map((u) => u.split(' · ')[1])
  function family(g: string) {
    const items = options(g)
    setGroup(g)
    setSource(items[0])
    setTarget(items[1] ?? items[0])
    setAnswer(null)
  }
  if (!choices.length)
    return (
      <p role="status">
        {problem || 'Loading units…'}{' '}
        {problem && <button onClick={() => setRetry((n) => n + 1)}>Retry</button>}
      </p>
    )
  return (
    <div className="space-y-3">
      <label className="block">
        Quantity
        <select aria-label="Quantity" className={FIELD + ' block'} value={group} onChange={(e) => family(e.target.value)}>
          {groups.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
      </label>
      <label className="block">
        Value
        <input
          className={FIELD + ' block'}
          type="number"
          step="any"
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            setAnswer(null)
          }}
        />
      </label>
      <div className="flex flex-wrap items-end gap-3">
        {[true, false].map((from) => (
          <label key={String(from)}>
            {from ? 'From' : 'To'}
            <select
              className={FIELD + ' block'}
              aria-label={from ? 'From' : 'To'}
              value={from ? source : target}
              onChange={(e) => {
                ;(from ? setSource : setTarget)(e.target.value)
                setAnswer(null)
              }}
            >
              {options(group).map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </label>
        ))}
        <button
          onClick={() => {
            setSource(target)
            setTarget(source)
            setAnswer(null)
          }}
        >
          Swap units
        </button>
      </div>
      {problem && <p role="alert">{problem}</p>}
      {answer && (
        <>
          <output aria-live="polite" className="block text-2xl">
            {answer.text}
          </output>
          <details>
            <summary>All equivalent units</summary>
            <table>
              <tbody>
                {answer.rows?.map(([unit, amount]) => (
                  <tr key={String(unit)}>
                    <th className="text-left pr-4">{unit}</th>
                    <td>{amount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </div>
  )
}
