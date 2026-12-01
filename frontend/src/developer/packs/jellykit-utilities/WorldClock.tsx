import { useEffect, useState } from 'react'
import { FIELD } from '../../../components/ui'
import type { DevOutput } from '../../types'

const defaults = ['UTC', 'America/Vancouver', 'Europe/London', 'Asia/Tokyo']
const options = Array.from(
  new Set(['UTC', ...Intl.supportedValuesOf('timeZone'), ...defaults]),
).sort()
const key = 'pdfer.world-clocks'
function restore(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (Array.isArray(stored))
      return [
        ...new Set(
          stored.filter(
            (x): x is string => typeof x === 'string' && options.includes(x),
          ),
        ),
      ].slice(0, 32)
  } catch {
    /* A temporary storage restriction still allows using the clock. */
  }
  return defaults
}
export function WorldClock({ active }: { active: boolean }) {
  const [zones, setZones] = useState(restore),
    [zone, setZone] = useState('Europe/Paris'),
    [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  function save(next: string[]) {
    setZones(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      /* Session still works. */
    }
  }
  return (
    <div className="space-y-4">
      <label>
        City or time zone{' '}
        <select
          className={FIELD}
          value={zone}
          onChange={(e) => setZone(e.target.value)}
        >
          {options.map((z) => (
            <option key={z} value={z}>
              {z.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </label>{' '}
      <button
        disabled={zones.includes(zone) || zones.length >= 32}
        onClick={() => save([...zones, zone])}
      >
        Add clock
      </button>
      <ul className="grid gap-3 sm:grid-cols-2">
        {zones.map((z) => (
          <li key={z} className="rounded border p-3">
            <strong>{z.replaceAll('_', ' ')}</strong>
            <p className="font-mono text-xl">
              <time dateTime={now.toISOString()}>
                {new Intl.DateTimeFormat(undefined, {
                  timeZone: z,
                  hour: 'numeric',
                  minute: '2-digit',
                  second: '2-digit',
                  timeZoneName: 'short',
                }).format(now)}
              </time>
            </p>
            <p>
              {new Intl.DateTimeFormat(undefined, {
                timeZone: z,
                dateStyle: 'full',
              }).format(now)}
            </p>
            <button
              aria-label={'Remove ' + z}
              onClick={() => save(zones.filter((x) => x !== z))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
export function Swatches({ output }: { output: DevOutput }) {
  return (
    <div aria-label="Color swatches" className="flex flex-wrap gap-1">
      {output.rows?.map((row, i) => (
        <span
          key={i}
          title={String(row[0])}
          aria-label={String(row[0])}
          className="h-8 w-8 rounded border"
          style={{ backgroundColor: String(row[0]) }}
        />
      ))}
    </div>
  )
}
