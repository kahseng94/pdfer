export type Phase = 'Timer' | 'Focus' | 'Short break' | 'Long break'
export type Settings = { focus: number; short: number; long: number; every: number; timer: number }
export type Clock = {
  phase: Phase
  sessions: number
  remaining: number
  deadline: number | null
  finished: boolean
}
export const defaults: Settings = {
  focus: 25 * 60000,
  short: 5 * 60000,
  long: 15 * 60000,
  every: 4,
  timer: 5 * 60000,
}
export const startClock = (phase: Phase, length: number): Clock => ({
  phase,
  sessions: 0,
  remaining: length,
  deadline: null,
  finished: false,
})

export function nextPhase(clock: Clock, settings: Settings): Clock {
  if (clock.phase === 'Timer') return { ...clock, remaining: 0, deadline: null, finished: true }
  const sessions = clock.sessions + (clock.phase === 'Focus' ? 1 : 0)
  const phase =
    clock.phase === 'Focus' ? (sessions % settings.every === 0 ? 'Long break' : 'Short break') : 'Focus'
  const length = phase === 'Focus' ? settings.focus : phase === 'Long break' ? settings.long : settings.short
  return {
    phase,
    sessions,
    remaining: length,
    deadline: clock.deadline === null ? null : clock.deadline + length,
    finished: false,
  }
}

/** The stored deadline, rather than the polling interval, determines elapsed time after sleep. */
export function advance(clock: Clock, now: number, settings: Settings): Clock {
  let state = clock
  while (state.deadline !== null && state.deadline <= now) {
    state = nextPhase(state, settings)
    if (state.deadline !== null && state.phase === 'Focus' && state.sessions % settings.every === 0) {
      const cycle = settings.every * settings.focus + (settings.every - 1) * settings.short + settings.long
      const full = Math.max(0, Math.floor((now - state.deadline) / cycle))
      if (full)
        state = {
          ...state,
          deadline: state.deadline + full * cycle,
          sessions: state.sessions + full * settings.every,
        }
    }
  }
  return state
}
export function clockText(milliseconds: number, precision = false) {
  const ms = Math.max(0, milliseconds)
  const seconds = precision ? Math.floor(ms / 1000) : Math.ceil(ms / 1000)
  const pad = (v: number) => String(v).padStart(2, '0')
  return (
    (seconds >= 3600 ? Math.floor(seconds / 3600) + ':' : '') +
    pad(Math.floor(seconds / 60) % 60) +
    ':' +
    pad(seconds % 60) +
    (precision ? '.' + pad(Math.floor((ms % 1000) / 10)) : '')
  )
}
export function targetText(delta: number) {
  const s = Math.floor(Math.abs(delta) / 1000)
  return (
    Math.floor(s / 86400) +
    'd ' +
    String(Math.floor(s / 3600) % 24).padStart(2, '0') +
    'h ' +
    String(Math.floor(s / 60) % 60).padStart(2, '0') +
    'm ' +
    String(s % 60).padStart(2, '0') +
    's'
  )
}
