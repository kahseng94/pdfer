import type { FormValues, Runner } from '../../types'

function integer(value: string, label: string, max: number) {
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 1 || n > max)
    throw new Error(
      label + ' must be a whole number between 1 and ' + max + '.',
    )
  return n
}

export function below(limit: bigint): bigint {
  if (limit < 1n) throw new Error('The range must contain at least one value.')
  if (limit === 1n) return 0n
  const bits = (limit - 1n).toString(2).length
  const bytes = new Uint8Array(Math.ceil(bits / 8))
  let value: bigint
  do {
    crypto.getRandomValues(bytes)
    bytes[0] &= 255 >>> (bytes.length * 8 - bits)
    value = 0n
    for (const b of bytes) value = value * 256n + BigInt(b)
  } while (value >= limit)
  return value
}

// A sparse Fisher–Yates draw works even when the population is larger than a JS array.
function draw(size: bigint, count: number, unique: boolean): bigint[] {
  if (unique && BigInt(count) > size)
    throw new Error('There are fewer available entries than requested results.')
  const swaps = new Map<bigint, bigint>()
  return Array.from({ length: count }, (_, i) => {
    if (!unique) return below(size)
    const remaining = size - BigInt(i)
    const index = below(remaining)
    const last = remaining - 1n
    const chosen = swaps.get(index) ?? index
    swaps.set(index, swaps.get(last) ?? last)
    return chosen
  })
}

function bound(value: string) {
  if (!/^[+-]?\d{1,128}$/.test(value.trim()))
    throw new Error('Enter an integer of up to 128 digits for each bound.')
  return BigInt(value.trim())
}
const first =
  'Ada Aisha Amari Ana Anika Ben Caleb Carmen Dara Elena Eli Farah Felix Gabriel Hana Idris Ines Isha Iris Jin Kai Kira Leo Lin Luca Maya Mei Mika Mira Nadia Noa Omar Priya Ravi Remy Sam Sofia Tariq Yuki Zoe'.split(
    ' ',
  )
const last =
  'Ahmed Alvarez Anders Bailey Brooks Chen Costa Desai Evans Flores Ford Garcia Hale Ito Khan Kim Laurent Lee Martin Meyer Moreno Nair Okafor Park Patel Perez Reed Rossi Silva Singh Tan Tran Vega Wang Wong Young'.split(
    ' ',
  )
const choice = <T>(items: T[]) => items[Number(below(BigInt(items.length)))]
const countFor = (v: FormValues) => integer(v.count, 'Count', 1000)

export function formats(rgb: [number, number, number]) {
  const [r, g, b] = rgb.map((c) => c / 255),
    high = Math.max(r, g, b),
    low = Math.min(r, g, b)
  const d = high - low,
    lightness = (high + low) / 2
  const hue =
    d === 0
      ? 0
      : high === r
        ? (g - b) / d
        : high === g
          ? (b - r) / d + 2
          : (r - g) / d + 4
  const saturation = d === 0 ? 0 : d / (1 - Math.abs(2 * lightness - 1))
  return [
    '#' +
      rgb
        .map((c) => c.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase(),
    'rgb(' + rgb.join(', ') + ')',
    'hsl(' +
      Math.round((hue * 60 + 360) % 360) +
      ', ' +
      Math.round(saturation * 100) +
      '%, ' +
      Math.round(lightness * 100) +
      '%)',
  ]
}

export const draws: Record<string, Runner> = {
  'random-number': (v) => {
    const min = bound(v.min),
      max = bound(v.max)
    if (max < min) throw new Error('Maximum must be at least the minimum.')
    const values = draw(max - min + 1n, countFor(v), v.unique === 'No').map(
      (n) => min + n,
    )
    if (v.sort !== 'As drawn')
      values.sort(
        (a, b) =>
          (a < b ? -1 : a > b ? 1 : 0) * (v.sort === 'Ascending' ? 1 : -1),
      )
    return { text: values.join('\n') }
  },
  'random-color': (v) => ({
    columns: ['HEX', 'RGB', 'HSL'],
    rows: Array.from({ length: countFor(v) }, () => {
      const [r, g, b] = crypto.getRandomValues(new Uint8Array(3))
      return formats([r, g, b])
    }),
  }),
  'random-name': (v) => ({
    text: Array.from({ length: countFor(v) }, () => {
      const a = choice(first),
        b = choice(last)
      if (v.mode === 'First names') return a
      if (v.mode === 'Last names') return b
      if (v.mode === 'Usernames')
        return (
          (a + '.' + b).toLowerCase() + below(1000n).toString().padStart(3, '0')
        )
      return a + ' ' + b
    }).join('\n'),
  }),
  'random-picker': (v) => {
    const items = v.input
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (items.length === 0 || items.length > 100000)
      throw new Error('Enter between 1 and 100,000 non-empty lines.')
    const shuffle = v.mode === 'Shuffle all'
    return {
      text: draw(
        BigInt(items.length),
        shuffle ? items.length : countFor(v),
        v.mode !== 'With replacement',
      )
        .map((i) => items[Number(i)])
        .join('\n'),
    }
  },
  'dice-roller': (v) => {
    const coin = v.die === 'Coin'
    const sides = coin
      ? 2
      : integer(
          v.die === 'Custom die' ? v.sides : v.die.slice(1),
          'Sides',
          1000000,
        )
    const rolls = draw(BigInt(sides), countFor(v), false).map(
      (n) => Number(n) + 1,
    )
    return {
      columns: ['Draw', coin ? 'Face' : 'Roll'],
      rows: rolls.map((n, i) => [
        i + 1,
        coin ? (n === 1 ? 'Heads' : 'Tails') : n,
      ]),
      text: coin
        ? rolls.filter((n) => n === 1).length +
          ' heads, ' +
          rolls.filter((n) => n === 2).length +
          ' tails'
        : 'Total: ' + rolls.reduce((a, b) => a + b, 0),
    }
  },
}
