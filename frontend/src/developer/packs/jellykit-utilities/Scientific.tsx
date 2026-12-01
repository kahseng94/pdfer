import { useEffect, useRef, useState } from 'react'
import { runCatalog } from '../../types'
import { Button, FIELD } from '../../../components/ui'

type Entry = { expression: string; result: string; angle: string }
export function Scientific({ active }: { active: boolean }) {
  const [expression, setExpression] = useState('sqrt(81) + sin(30)'),
    [angle, setAngle] = useState('Degrees')
  const [result, setResult] = useState(''),
    [error, setError] = useState(''),
    [history, setHistory] = useState<Entry[]>([])
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLInputElement>(null),
    pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (!active) pending.current?.abort()
  }, [active])
  function edit(value: string) {
    pending.current?.abort()
    setExpression(value)
    setResult('')
    setError('')
    setBusy(false)
  }
  function insert(text: string) {
    const field = box.current,
      start = field?.selectionStart ?? expression.length,
      end = field?.selectionEnd ?? start
    edit(expression.slice(0, start) + text + expression.slice(end))
    requestAnimationFrame(() => {
      field?.focus()
      field?.setSelectionRange(start + text.length, start + text.length)
    })
  }
  async function run() {
    pending.current?.abort()
    const req = new AbortController()
    pending.current = req
    setBusy(true)
    setError('')
    try {
      const answer = await runCatalog(
        'scientific-calculator',
        { input: expression, angle, ans: history[0]?.result ?? '0' },
        [],
        req.signal,
      )
      if (!req.signal.aborted && answer.text !== undefined) {
        const value = answer.text
        setResult(value)
        setHistory((rows) => [{ expression, result: value, angle }, ...rows].slice(0, 30))
      }
    } catch (e) {
      if (!req.signal.aborted) {
        setResult('')
        setError((e as Error).message)
      }
    } finally {
      if (pending.current === req) setBusy(false)
    }
  }
  return (
    <div className="space-y-3">
      <label className="block text-sm">
        Expression
        <input
          ref={box}
          value={expression}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void run()
            }
          }}
          className={FIELD + ' block w-full font-mono'}
        />
      </label>
      <label className="block text-sm">
        Angle unit
        <select
          value={angle}
          onChange={(e) => {
            setAngle(e.target.value)
            edit(expression)
          }}
          className={FIELD + ' block'}
        >
          <option>Degrees</option>
          <option>Radians</option>
        </select>
      </label>
      <div className="flex flex-wrap gap-2" aria-label="Functions">
        {[
          'sin(',
          'cos(',
          'tan(',
          'sqrt(',
          'ln(',
          'log(',
          'exp(',
          'factorial(',
          'pi',
          'ans',
          '^',
          '(',
          ')',
        ].map((fn) => (
          <button key={fn} className="rounded border px-2 py-1 font-mono" onClick={() => insert(fn)}>
            {fn}
          </button>
        ))}
      </div>
      <Button disabled={busy || !expression.trim()} onClick={() => void run()}>
        Evaluate
      </Button>
      {error && <p role="alert">{error}</p>}
      {result && <output className="block font-mono text-2xl">{result}</output>}
      {history.length > 0 && (
        <details>
          <summary className="cursor-pointer">Calculation history ({history.length})</summary>
          <ol>
            {history.map((h, i) => (
              <li key={i}>
                <button
                  className="text-left font-mono"
                  onClick={() => {
                    setAngle(h.angle)
                    edit(h.expression)
                  }}
                >
                  {h.expression} = {h.result} ({h.angle})
                </button>
              </li>
            ))}
          </ol>
          <button className="text-sm" onClick={() => setHistory([])}>
            Clear history
          </button>
        </details>
      )}
    </div>
  )
}
