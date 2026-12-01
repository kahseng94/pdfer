import { useEffect, useRef, useState } from 'react'
import { Button, FIELD } from '../../../components/ui'
import {
  advance,
  clockText,
  defaults,
  nextPhase,
  startClock,
  targetText,
  type Clock,
  type Settings,
} from './clockState'

const time = () => performance.timeOrigin + performance.now()
function useNow(running: boolean, interval: number) {
  const [now, setNow] = useState(time)
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(time()), interval)
    return () => window.clearInterval(timer)
  }, [running, interval])
  return now
}
function read<T>(key: string, initial: T, valid: (v: T) => boolean): T {
  try {
    const v = JSON.parse(sessionStorage.getItem(key) || 'null')
    return v && valid(v) ? v : initial
  } catch {
    return initial
  }
}
function save(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value))
  } catch {
    /*Session-only clocks still work without storage.*/
  }
}
const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0

type Watch = { start: number | null; elapsed: number; laps: number[] }
const freshWatch: Watch = { start: null, elapsed: 0, laps: [] }
export function Stopwatch({ active }: { active: boolean }) {
  const key = 'pdfer.tools.stopwatch.v1'
  const [watch, setWatch] = useState(() =>
    read(
      key,
      freshWatch,
      (s) =>
        finite(s.elapsed) &&
        (s.start === null || finite(s.start)) &&
        Array.isArray(s.laps) &&
        s.laps.length <= 1000 &&
        s.laps.every(finite),
    ),
  )
  const now = useNow(active && watch.start !== null, 50)
  const elapsed = watch.elapsed + (watch.start === null ? 0 : Math.max(0, now - watch.start))
  const exact = () => watch.elapsed + (watch.start === null ? 0 : Math.max(0, time() - watch.start))
  function change(s: Watch) {
    setWatch(s)
    save(key, s)
  }
  return (
    <div className="space-y-4">
      <output aria-label="Elapsed time" className="block font-mono text-4xl tabular-nums">
        {clockText(elapsed, true)}
      </output>
      <div className="flex flex-wrap gap-3">
        <Button
          onClick={() =>
            change(
              watch.start === null
                ? { ...watch, start: time() }
                : { ...watch, start: null, elapsed: exact() },
            )
          }
        >
          {watch.start === null ? (watch.elapsed ? 'Resume' : 'Start') : 'Pause'}
        </Button>
        <button
          disabled={watch.start === null || watch.laps.length >= 1000}
          onClick={() => change({ ...watch, laps: [...watch.laps, exact()] })}
        >
          Lap
        </button>
        <button onClick={() => change(freshWatch)}>Reset</button>
      </div>
      {watch.laps.length > 0 && (
        <table aria-label="Lap times" className="text-left text-sm">
          <thead>
            <tr>
              <th>Lap</th>
              <th className="px-4">Split</th>
              <th>Elapsed</th>
            </tr>
          </thead>
          <tbody>
            {watch.laps
              .map((v, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td className="px-4 font-mono">{clockText(v - (watch.laps[i - 1] ?? 0), true)}</td>
                  <td className="font-mono">{clockText(v, true)}</td>
                </tr>
              ))
              .reverse()}
          </tbody>
        </table>
      )}
    </div>
  )
}
function localTarget() {
  const d = new Date(Date.now() + 86400000)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
export function TargetCountdown({ active }: { active: boolean }) {
  const [target, setTarget] = useState(() =>
    read('pdfer.tools.target.v1', localTarget(), (x) => typeof x === 'string' && x.length < 40),
  )
  const now = useNow(active, 250)
  const timestamp = new Date(target).getTime()
  return (
    <div className="space-y-4">
      <label className="block text-sm">
        Local date and time
        <input
          className={FIELD + ' mt-1 block'}
          type="datetime-local"
          value={target}
          onChange={(e) => {
            setTarget(e.target.value)
            save('pdfer.tools.target.v1', e.target.value)
          }}
        />
      </label>
      {Number.isFinite(timestamp) ? (
        <>
          <p className="text-sm">{timestamp >= now ? 'Time remaining' : 'Time since the event'}</p>
          <output className="block font-mono text-3xl">{targetText(timestamp - now)}</output>
        </>
      ) : (
        <p>Choose a target date.</p>
      )}
    </div>
  )
}

function validSettings(s: Settings) {
  return (
    !!s &&
    ['focus', 'short', 'long', 'timer'].every(
      (k) =>
        finite(s[k as keyof Settings]) &&
        s[k as keyof Settings] >= 1000 &&
        s[k as keyof Settings] <= 7 * 86400000,
    ) &&
    Number.isInteger(s.every) &&
    s.every >= 1 &&
    s.every <= 100
  )
}
function validClock(s: Clock) {
  return (
    !!s &&
    ['Focus', 'Short break', 'Long break', 'Timer'].includes(s.phase) &&
    finite(s.remaining) &&
    (s.deadline === null || finite(s.deadline)) &&
    Number.isInteger(s.sessions) &&
    s.sessions >= 0 &&
    typeof s.finished === 'boolean'
  )
}
function Intervals({ active, pomodoro }: { active: boolean; pomodoro: boolean }) {
  const key = 'pdfer.tools.' + (pomodoro ? 'pomodoro' : 'timer') + '.v1'
  const [config, setConfig] = useState(() => read(key + '.settings', defaults, validSettings))
  const [clock, setClock] = useState(() =>
    read(
      key + '.clock',
      startClock(pomodoro ? 'Focus' : 'Timer', pomodoro ? config.focus : config.timer),
      validClock,
    ),
  )
  const [sound, setSound] = useState(true)
  const [minutes, setMinutes] = useState(String(Math.floor(config.timer / 60000)))
  const [seconds, setSeconds] = useState(String(Math.floor(config.timer / 1000) % 60))
  const [schedule, setSchedule] = useState({
    focus: String(config.focus / 60000),
    short: String(config.short / 60000),
    long: String(config.long / 60000),
    every: String(config.every),
  })
  const [error, setError] = useState('')
  const audio = useRef<AudioContext | null>(null)
  const now = useNow(active && clock.deadline !== null, 150)
  const lastSignal = useRef<number | null>(null)
  useEffect(
    () => () => {
      void audio.current?.close().catch(() => {})
    },
    [],
  )
  function change(value: Clock) {
    setClock(value)
    save(key + '.clock', value)
  }
  function unlock() {
    if (!sound) return
    try {
      audio.current ??= new AudioContext()
      void audio.current.resume().catch(() => {})
    } catch {
      /*Visual completion remains available.*/
    }
  }
  useEffect(() => {
    if (!active || clock.deadline === null) return
    const id = window.setInterval(() => {
      const next = advance(clock, time(), config)
      if (next === clock) return
      if (sound && audio.current?.state === 'running' && lastSignal.current !== clock.deadline) {
        const ac = audio.current
        const osc = ac.createOscillator()
        const gain = ac.createGain()
        osc.frequency.value = next.phase === 'Focus' ? 660 : 880
        gain.gain.setValueAtTime(0.12, ac.currentTime)
        gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.4)
        osc.connect(gain)
        gain.connect(ac.destination)
        osc.start()
        osc.stop(ac.currentTime + 0.42)
        osc.onended = () => {
          osc.disconnect()
          gain.disconnect()
        }
      }
      lastSignal.current = clock.deadline
      setClock(next)
      save(key + '.clock', next)
    }, 100)
    return () => clearInterval(id)
  }, [active, clock, config, key, sound])
  function settings(): Settings | null {
    const v = { ...config }
    if (pomodoro) {
      for (const k of ['focus', 'short', 'long'] as const) {
        const min = Number(schedule[k])
        if (!Number.isFinite(min) || min < 1 / 60 || min > 1440) {
          setError('Each phase must be between 1 second and 24 hours.')
          return null
        }
        v[k] = Math.round(min * 60000)
      }
      v.every = Number(schedule.every)
      if (!Number.isInteger(v.every) || v.every < 1 || v.every > 100) {
        setError('Enter 1–100 focus sessions per long break.')
        return null
      }
    } else {
      const m = Number(minutes),
        s = Number(seconds)
      if (
        !Number.isInteger(m) ||
        !Number.isInteger(s) ||
        m < 0 ||
        s < 0 ||
        s > 59 ||
        m * 60 + s < 1 ||
        m * 60 + s > 604800
      ) {
        setError('Set a duration from one second to seven days.')
        return null
      }
      v.timer = (m * 60 + s) * 1000
    }
    setError('')
    setConfig(v)
    save(key + '.settings', v)
    return v
  }
  const isFresh =
    clock.deadline === null &&
    (clock.finished ||
      (clock.remaining === (pomodoro ? config.focus : config.timer) &&
        clock.sessions === 0 &&
        clock.phase === (pomodoro ? 'Focus' : 'Timer')))
  function start() {
    const cfg = isFresh ? settings() : config
    if (!cfg) return
    unlock()
    const next = isFresh ? startClock(pomodoro ? 'Focus' : 'Timer', pomodoro ? cfg.focus : cfg.timer) : clock
    change({ ...next, finished: false, deadline: time() + next.remaining })
  }
  const remaining = clock.deadline === null ? clock.remaining : Math.max(0, clock.deadline - now)
  return (
    <div className="space-y-4">
      {pomodoro ? (
        <fieldset disabled={!isFresh} className="grid gap-2 sm:grid-cols-2">
          {(['focus', 'short', 'long', 'every'] as const).map((k) => (
            <label className="text-sm" key={k}>
              {
                {
                  focus: 'Focus minutes',
                  short: 'Short-break minutes',
                  long: 'Long-break minutes',
                  every: 'Sessions per long break',
                }[k]
              }
              <input
                type="number"
                step={k === 'every' ? 1 : 'any'}
                className={FIELD + ' block w-full'}
                value={schedule[k]}
                onChange={(e) => setSchedule({ ...schedule, [k]: e.target.value })}
              />
            </label>
          ))}
        </fieldset>
      ) : (
        <fieldset disabled={!isFresh} className="flex gap-3">
          <label>
            Minutes
            <input
              className={FIELD + ' block w-28'}
              type="number"
              min={0}
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
            />
          </label>
          <label>
            Seconds
            <input
              className={FIELD + ' block w-28'}
              type="number"
              min={0}
              max={59}
              value={seconds}
              onChange={(e) => setSeconds(e.target.value)}
            />
          </label>
        </fieldset>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} />
        Sound on completion
      </label>
      <p role="status">
        {clock.finished
          ? 'Time is up'
          : pomodoro
            ? clock.phase + ' · ' + clock.sessions + ' focus sessions completed'
            : clock.deadline
              ? 'Counting down'
              : isFresh
                ? 'Ready'
                : 'Paused'}
      </p>
      <output aria-label="Time remaining" className="block font-mono text-4xl">
        {clockText(remaining)}
      </output>
      <div className="flex flex-wrap gap-3">
        {clock.deadline === null ? (
          <Button onClick={start}>{isFresh ? 'Start' : 'Resume'}</Button>
        ) : (
          <Button
            onClick={() => {
              const next = advance(clock, time(), config)
              change({ ...next, deadline: null, remaining: Math.max(0, (next.deadline ?? time()) - time()) })
            }}
          >
            Pause
          </Button>
        )}
        <button
          onClick={() => {
            lastSignal.current = null
            setError('')
            change(startClock(pomodoro ? 'Focus' : 'Timer', pomodoro ? config.focus : config.timer))
          }}
        >
          Reset
        </button>
        {pomodoro && !isFresh && (
          <button
            onClick={() => {
              const next = nextPhase({ ...clock, deadline: null }, config)
              change({ ...next, deadline: clock.deadline === null ? null : time() + next.remaining })
            }}
          >
            Next phase
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
export function Timer({ active }: { active: boolean }) {
  return <Intervals active={active} pomodoro={false} />
}
export function Pomodoro({ active }: { active: boolean }) {
  return <Intervals active={active} pomodoro />
}
