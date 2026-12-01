import { Keyboard } from './Keyboard'
import { runRemote, type Runner } from '../../types'

export const runners: Record<string, Runner> = {
  'user-agent': (v, _files, signal) =>
    runRemote('user-agent', { ...v, input: v.input || navigator.userAgent }, [], signal),
  'browser-info': () => ({
    columns: ['Property', 'Value'],
    rows: [
      ['User agent', navigator.userAgent],
      ['Language', navigator.language],
      ['Available languages', navigator.languages.join(', ')],
      ['Time zone', Intl.DateTimeFormat().resolvedOptions().timeZone],
      ['Viewport', innerWidth + ' × ' + innerHeight],
      ['Screen', screen.width + ' × ' + screen.height],
      ['Pixel ratio', devicePixelRatio],
      ['Color depth', screen.colorDepth],
      ['Logical processors', navigator.hardwareConcurrency],
      ['Pointer contacts', navigator.maxTouchPoints],
      ['Secure context', String(isSecureContext)],
      ['Web Crypto', String(!!crypto.subtle)],
      ['WebAssembly', String(typeof WebAssembly !== 'undefined')],
      ['IndexedDB', String('indexedDB' in window)],
      ['Workers', String('Worker' in window)],
      ['Online', String(navigator.onLine)],
    ],
  }),
}
export const panels = { 'keyboard-tester': Keyboard }
