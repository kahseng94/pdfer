import { useEffect, useState } from 'react'
import { runRemote, type DevOutput } from '../../types'
import { FIELD } from '../../../components/ui'

export function Permissions({ active }: { active: boolean }) {
  const [mode, setMode] = useState('755')
  const [mask, setMask] = useState('022')
  const [result, setResult] = useState<DevOutput | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    runRemote('chmod-calculator', { input: mode, umask: mask }, [], controller.signal)
      .then((r) => {
        if (!controller.signal.aborted) {
          setResult(r)
          setError('')
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setResult(null)
          setError(e.message)
        }
      })
    return () => controller.abort()
  }, [mode, mask, active])
  const octal = result?.rows?.[0]?.[1]
  const n = /^[0-7]{3,4}$/.test(mode) ? parseInt(mode, 8) : parseInt(String(octal ?? '0'), 8)
  function box(bit: number, label: string) {
    return (
      <label key={bit} className="flex gap-2">
        <input
          type="checkbox"
          checked={!!(n & bit)}
          onChange={() => setMode((n ^ bit).toString(8).padStart(3, '0'))}
        />
        {label}
      </label>
    )
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <label>
          Mode
          <input className={FIELD + ' block'} value={mode} onChange={(e) => setMode(e.target.value)} />
        </label>
        <label>
          Umask
          <input className={FIELD + ' block'} value={mask} onChange={(e) => setMask(e.target.value)} />
        </label>
      </div>
      <div className="grid grid-cols-3 gap-4">
        {['Owner', 'Group', 'Other'].map((group, i) => (
          <fieldset key={group}>
            <legend>{group}</legend>
            {['Read', 'Write', 'Execute'].map((p, j) => box(1 << (8 - 3 * i - j), p))}
          </fieldset>
        ))}
      </div>
      <div className="flex flex-wrap gap-4">
        {box(0o4000, 'Set user ID')}
        {box(0o2000, 'Set group ID')}
        {box(0o1000, 'Sticky bit')}
      </div>
      {error && <p role="alert">{error}</p>}
      {result?.rows && (
        <dl>
          {result.rows.map(([k, v]) => (
            <div key={String(k)} className="flex gap-4">
              <dt>{k}</dt>
              <dd className="font-mono">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
