import { Stopwatch, Timer, Pomodoro, TargetCountdown } from './Clocks'
import { QrScanner } from './QrScanner'
import { Scientific } from './Scientific'
import { UnitConverter } from './UnitConverter'

export const panels = {
  'unit-converter': UnitConverter,
  'scientific-calculator': Scientific,
  'qr-scanner': QrScanner,
  stopwatch: Stopwatch,
  timer: Timer,
  'pomodoro-timer': Pomodoro,
  'countdown-timer': TargetCountdown,
}
