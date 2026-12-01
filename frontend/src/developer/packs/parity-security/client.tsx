import type { DevOutput, FormValues, Runner } from '../../types'
import { KeyPanel } from './KeyPanel'
import { unbase64url } from './keys'

export const panels = {
  'key-pair-generator': KeyPanel,
  'rsa-key-generator': ({ active }: { active: boolean }) => <KeyPanel active={active} rsa />,
}

const alphabetGroups = {
  lowercase: 'abcdefghijklmnopqrstuvwxyz',
  uppercase: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.<>/?|~',
}
export function passwords(v: FormValues): DevOutput {
  const length = Number(v.length), quantity = Number(v.quantity)
  if (!Number.isInteger(length) || length < 1 || length > 4096) throw new Error('Choose a length from 1 to 4,096 characters.')
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new Error('Choose between 1 and 100 passwords.')
  let chars = v.custom || Object.entries(alphabetGroups).filter(([k]) => v[k] === 'Yes').map(([, s]) => s).join('')
  if (v.ambiguous === 'Yes') chars = chars.replace(/[O0Il1]/g, '')
  const alphabet = Array.from(new Set(chars))
  if (alphabet.length < 2) throw new Error('Choose an alphabet containing at least two different characters.')
  const limit = 0x100000000 - 0x100000000 % alphabet.length
  const make = () => {
    const values = new Uint32Array(Math.min(length, 256))
    let s = '', count = 0
    while (count < length) {
      crypto.getRandomValues(values)
      for (const n of values) {
        if (n >= limit) continue
        s += alphabet[n % alphabet.length]
        if (++count === length) break
      }
    }
    return s
  }
  return { text: Array.from({ length: quantity }, make).join('\n'), columns: ['Measure', 'Value'],
    rows: [['Alphabet size', alphabet.length], ['Length', length], ['Entropy per password', (length * Math.log2(alphabet.length)).toFixed(1) + ' bits']] }
}

export function redact(v: FormValues): DevOutput {
  const spans: { start: number; end: number; label: string }[] = []
  function collect(pattern: RegExp, label: string, accept: (s: string) => boolean = () => true) {
    for (const match of v.input.matchAll(pattern)) if (accept(match[0])) spans.push({ start: match.index, end: match.index + match[0].length, label })
  }
  if (v.emails === 'Yes') collect(/[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, 'Email')
  if (v.cards === 'Yes') collect(/(?<!\d)\d(?:[ -]?\d){12,18}(?![ -]?\d)/g, 'Card')
  if (v.phones === 'Yes') collect(/(?<![\p{L}\p{N}])(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,4}\)|\d{1,4})[ .-]?(?:\(\d{2,4}\)[ .-]?)?\d(?:[ .-]?\d){5,10}(?:[ \t]*(?:ext\.?|x)[ \t]*\d{1,6})?(?!\d)/giu, 'Phone',
    s => !/^\d{4}-\d{2}-\d{2}$/.test(s) && s.replace(/(?:ext\.?|x).*/i, '').replace(/\D/g, '').length <= 15)
  for (const name of new Set((v.names || '').split(/\r\n?|\n/).map(s => s.trim()).filter(Boolean))) {
    const pattern = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    collect(new RegExp('(?<![\\p{L}\\p{N}_])' + pattern + '(?![\\p{L}\\p{N}_])', 'giu'), 'Name')
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end)
  const merged: typeof spans = []
  for (const span of spans) {
    const previous = merged.at(-1)
    if (previous && span.start < previous.end) { previous.end = Math.max(previous.end, span.end); continue }
    merged.push({ ...span })
  }
  let at = 0, output = ''
  const counts = new Map<string, number>()
  for (const span of merged) {
    output += v.input.slice(at, span.start) + (v.style === 'Category label' ? '[' + span.label.toUpperCase() + ']' : '█'.repeat(Array.from(v.input.slice(span.start, span.end)).length))
    at = span.end
    counts.set(span.label, (counts.get(span.label) || 0) + 1)
  }
  return { text: output + v.input.slice(at), columns: ['Masked content', 'Count'], rows: [...counts] }
}

function jwtObject(text: string, label: string): Record<string, unknown> {
  try {
    const obj = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(unbase64url(text)))
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj
  } catch { /* Return a message identifying the affected portion without the token. */ }
  throw new Error('The JWT ' + label + ' must be a Base64url-encoded JSON object.')
}
export async function inspectToken(v: FormValues, now = Date.now() / 1000): Promise<DevOutput> {
  const parts = v.input.trim().split('.')
  if (parts.length !== 3) throw new Error('Enter a JWT with three dot-separated parts.')
  const [head, payload, signature] = parts
  const header = jwtObject(head, 'header'), claims = jwtObject(payload, 'payload')
  unbase64url(signature)
  const rows: (string | number)[][] = []
  const dates = new Map<string, number>()
  for (const name of ['exp', 'nbf', 'iat']) {
    if (!(name in claims)) continue
    const value = claims[name]
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(name + ' must be a NumericDate in seconds.')
    const date = new Date(value * 1000)
    if (!Number.isFinite(date.getTime())) throw new Error(name + ' falls outside the supported date range.')
    dates.set(name, value); rows.push([name + ' (UTC)', date.toISOString()])
  }
  const exp = dates.get('exp'), nbf = dates.get('nbf')
  let status = 'Active'
  if (exp !== undefined && nbf !== undefined && nbf >= exp) status = 'Invalid time window'
  else if (exp !== undefined && now >= exp) status = 'Expired'
  else if (nbf !== undefined && now < nbf) status = 'Not yet valid'
  else if (exp === undefined && nbf === undefined) status = 'No time limits specified'
  let verified = 'Unverified'
  if (v.verify && v.verify !== 'Inspect claims only') {
    const hash = { HS256: 'SHA-256', HS384: 'SHA-384', HS512: 'SHA-512' }[v.verify]
    if (!hash || header.alg !== v.verify) throw new Error('The token algorithm does not match the selected HMAC algorithm.')
    if (!v.secret) throw new Error('Enter the shared HMAC secret to verify the signature.')
    const enc = new TextEncoder()
    const key = await crypto.subtle.importKey('raw', enc.encode(v.secret), { name: 'HMAC', hash }, false, ['verify'])
    verified = await crypto.subtle.verify('HMAC', key, unbase64url(signature), enc.encode(head + '.' + payload)) ? 'Verified' : 'Invalid signature'
  }
  return { columns: ['Check', 'Result'], rows: [['Time claims', status], ['Signature', verified], ...rows], text: JSON.stringify({ header, claims }, null, 2) }
}

export const runners: Record<string, Runner> = {
  'password-generator': values => passwords(values),
  'text-redactor': values => redact(values),
  'jwt-inspect': values => inspectToken(values),
}
