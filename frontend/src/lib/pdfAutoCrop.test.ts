import { expect, it } from 'vitest'
import { EMPTY_CROP, POINTS_PER_MM } from './organize'
import { contentMargins } from './pdfAutoCrop'

it('leaves a white page at its original size and keeps padding around colored edge pixels', () => {
  const pixels = new Uint8ClampedArray(100 * 80 * 4).fill(255)
  expect(contentMargins(pixels, 100, 80, 2)).toEqual(EMPTY_CROP)
  // Draw one thin blue line at x = 20..60. All margins are physical millimetres.
  for (let x = 20; x <= 60; x++) pixels[(30 * 100 + x) * 4] = 12
  const margins = contentMargins(pixels, 100, 80, 2)
  expect(margins.left * POINTS_PER_MM).toBeCloseTo(7.5)
  expect(margins.top * POINTS_PER_MM).toBeCloseTo(12.5)
  expect(margins.right * POINTS_PER_MM).toBeCloseTo(17)
  expect(margins.bottom * POINTS_PER_MM).toBeCloseTo(22)
})
