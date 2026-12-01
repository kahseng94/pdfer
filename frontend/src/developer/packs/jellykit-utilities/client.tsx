import { draws } from './draws'
import { dimensions } from './dimensions'
import { WorldClock, Swatches } from './WorldClock'
import { Stopwatch, Timer, Pomodoro, TargetCountdown } from './Clocks'
import { QrScanner } from './QrScanner'
import { Scientific } from './Scientific'
import { UnitConverter } from './UnitConverter'

export const runners = { ...draws, ...dimensions }
export const previews = { 'random-color': Swatches }

export const panels = {
  'world-clock': WorldClock,
  'unit-converter': UnitConverter,
  'scientific-calculator': Scientific,
  'qr-scanner': QrScanner,
  stopwatch: Stopwatch,
  timer: Timer,
  'pomodoro-timer': Pomodoro,
  'countdown-timer': TargetCountdown,
}
