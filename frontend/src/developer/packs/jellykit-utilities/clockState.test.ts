import { expect, it } from 'vitest'
import { advance, clockText, defaults, nextPhase, startClock, targetText } from './clockState'

it('preserves elapsed phase time when a background tab wakes', () => {
  const cfg = { ...defaults, focus: 10_000, short: 2_000, long: 5_000, every: 2 }
  const first = { ...startClock('Focus', cfg.focus), deadline: 10_000 }
  expect(advance(first, 9999, cfg)).toBe(first)
  expect(advance(first, 11_000, cfg)).toMatchObject({ phase: 'Short break', sessions: 1, deadline: 12_000 })
  expect(advance(first, 23_000, cfg)).toMatchObject({ phase: 'Long break', sessions: 2, deadline: 27_000 })
  expect(advance(first, 27_000, cfg)).toMatchObject({ phase: 'Focus', sessions: 2, deadline: 37_000 })
  expect(advance(first, 270_000_000, cfg)).toMatchObject({
    phase: 'Focus',
    sessions: 20000,
    deadline: 270_010_000,
  })
})
it('finishes a one-shot timer and formats fractional stopwatch times', () => {
  const clock = { ...startClock('Timer', 5000), deadline: 5000 }
  expect(advance(clock, 5000, defaults)).toMatchObject({ finished: true, remaining: 0, deadline: null })
  expect(nextPhase(startClock('Focus', 1000), defaults).deadline).toBeNull()
  expect(clockText(3_661_234, true)).toBe('1:01:01.23')
  expect(clockText(1)).toBe('00:01')
  expect(targetText(-90061000)).toBe('1d 01h 01m 01s')
})
