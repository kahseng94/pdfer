import type { Runner } from '../../types'

const ratios = [
  [1, 1],
  [4, 3],
  [3, 2],
  [16, 9],
  [16, 10],
  [21, 9],
  [9, 16],
  [3, 4],
  [2, 3],
  [4, 5],
  [5, 4],
]
const sizes = [320, 640, 720, 1080, 1280, 1920, 2560, 3840]
function positive(raw: string) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0 || n > 1e10)
    throw new Error(
      'Enter positive dimensions and resolution up to ten billion.',
    )
  return n
}
function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a
}
const show = (n: number) => Number(n.toPrecision(8)).toString()

export const dimensions: Record<string, Runner> = {
  'aspect-ratio': (v) => {
    const [w, h] =
      v.preset === 'Custom'
        ? [positive(v.width), positive(v.height)]
        : v.preset.split(':').map(positive)
    if (![w, h].every(Number.isSafeInteger))
      throw new Error('Enter whole numbers for the original pixel dimensions.')
    const ratio = w / h,
      base = gcd(w, h),
      target = positive(v.target)
    const nearest = ratios.reduce((best, r) =>
      Math.abs(Math.log(r[0] / r[1] / ratio)) <
      Math.abs(Math.log(best[0] / best[1] / ratio))
        ? r
        : best,
    )
    const result =
      v.axis === 'Height'
        ? [Math.round(target * ratio), target]
        : [target, Math.round(target / ratio)]
    return {
      text:
        'Aspect ratio: ' +
        w / base +
        ':' +
        h / base +
        '\nNearest standard: ' +
        nearest.join(':') +
        '\nScaled dimensions: ' +
        result.join(' × ') +
        ' px',
      columns: ['Common width (px)', 'Height at this ratio (px)'],
      rows: sizes.map((width) => [width, Math.round(width / ratio)]),
    }
  },
  'dpi-calculator': (v) => {
    const perInch: Record<string, number> = { in: 1, cm: 2.54, mm: 25.4 }
    const factor = perInch[v.unit],
      dpi = positive(v.dpi),
      inverse = v.mode === 'Print to pixels'
    return {
      columns: [
        'Dimension',
        inverse ? 'Pixels' : 'Print size (' + v.unit + ')',
      ],
      rows: ['width', 'height'].map((k) => [
        k === 'width' ? 'Width' : 'Height',
        inverse
          ? Math.round((positive(v[k]) / factor) * dpi)
          : show((positive(v[k]) / dpi) * factor),
      ]),
    }
  },
  'iso-8601-formatter': (v) => {
    const raw = v.input.trim(),
      isDate = v.type === 'Date and time'
    if (
      isDate &&
      !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))?$/i.test(
        raw,
      )
    )
      throw new Error('Enter an ISO date or include a time and its UTC offset.')
    if (!isDate && !/^[+-]?\d+(?:\.\d+)?$/.test(raw))
      throw new Error('Enter a numeric Unix timestamp.')
    if (isDate) {
      const [year, month, day] = raw.slice(0, 10).split('-').map(Number)
      const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
      const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
      if (month < 1 || month > 12 || day < 1 || day > days[month - 1])
        throw new Error('Enter a valid calendar date.')
    }
    const d = new Date(
      isDate ? raw : Number(raw) * (v.type === 'Unix seconds' ? 1000 : 1),
    )
    if (!Number.isFinite(d.getTime()))
      throw new Error('Enter a date within the supported range.')
    return {
      columns: ['Format', 'Value'],
      rows: [
        ['ISO 8601 (UTC)', d.toISOString()],
        ['RFC 2822 (UTC)', d.toUTCString().replace('GMT', '+0000')],
        ['Unix seconds', Math.floor(d.getTime() / 1000)],
        ['Unix milliseconds', d.getTime()],
      ],
    }
  },
}
