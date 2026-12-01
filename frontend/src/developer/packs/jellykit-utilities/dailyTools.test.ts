import { expect, it } from 'vitest'
import { draws, formats } from './draws'
import { dimensions } from './dimensions'
const run = (id: string, values: Record<string, string>) =>
  (draws[id] ?? dimensions[id])(values, [], new AbortController().signal)
it('draws without replacement over huge inclusive integer ranges and sorts numerically', async () => {
  const n = 10n ** 40n
  const out = await run('random-number', {
    min: String(n),
    max: String(n + 7n),
    count: '8',
    unique: 'No',
    sort: 'Ascending',
  })
  expect(out.text?.split('\n')).toEqual(
    Array.from({ length: 8 }, (_, i) => String(n + BigInt(i))),
  )
  expect(() =>
    run('random-number', { min: '2', max: '1', count: '2' }),
  ).toThrow()
})
it('supports fair draws, coins and labeled color output', async () => {
  expect(
    new Set(
      (
        await run('random-picker', {
          input: 'A\nB\nC',
          count: '3',
          mode: 'Without replacement',
        })
      ).text?.split('\n'),
    ),
  ).toEqual(new Set(['A', 'B', 'C']))
  const coins = await run('dice-roller', { die: 'Coin', count: '6' })
  expect(coins.rows).toHaveLength(6)
  expect(
    coins.rows?.every((row) => ['Heads', 'Tails'].includes(String(row[1]))),
  ).toBe(true)
  expect(formats([255, 0, 0])).toEqual([
    '#FF0000',
    'rgb(255, 0, 0)',
    'hsl(0, 100%, 50%)',
  ])
  expect(
    (await run('random-name', { mode: 'Usernames', count: '4' })).text?.split(
      '\n',
    ),
  ).toHaveLength(4)
})
it('calculates print units in either direction and finds the nearest standard ratio', async () => {
  expect(
    (
      await run('dpi-calculator', {
        mode: 'Pixels to print',
        width: '3000',
        height: '2400',
        dpi: '300',
        unit: 'cm',
      })
    ).rows,
  ).toEqual([
    ['Width', '25.4'],
    ['Height', '20.32'],
  ])
  expect(
    (
      await run('dpi-calculator', {
        mode: 'Print to pixels',
        width: '254',
        height: '203.2',
        dpi: '300',
        unit: 'mm',
      })
    ).rows,
  ).toEqual([
    ['Width', 3000],
    ['Height', 2400],
  ])
  const ratio = await run('aspect-ratio', {
    preset: 'Custom',
    width: '1919',
    height: '1080',
    axis: 'Height',
    target: '720',
  })
  expect(ratio.text).toContain('Nearest standard: 16:9')
  expect(ratio.rows?.length).toBeGreaterThan(4)
})
it('honors explicit offsets and renders RFC 2822 and signed epochs', async () => {
  const date = await run('iso-8601-formatter', {
    type: 'Date and time',
    input: '1969-12-31T18:59:59-05:00',
  })
  expect(date.rows?.[1][1]).toBe('Wed, 31 Dec 1969 23:59:59 +0000')
  expect(date.rows?.[2][1]).toBe(-1)
})
