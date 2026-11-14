import { describe, expect, it } from 'vitest'
import { bookletSides, DEFAULT_IMPOSE, impositionCount, spacingProblem } from './imposition'

describe('bookletSides', () => {
  it('matches the backend order: front then back of each sheet', () => {
    expect(bookletSides(8)).toEqual([[8, 1], [2, 7], [6, 3], [4, 5]])
    expect(bookletSides(4)).toEqual([[4, 1], [2, 3]])
  })
  it('mirrors each side for right-edge binding', () => {
    expect(bookletSides(8, true)).toEqual([[1, 8], [7, 2], [3, 6], [5, 4]])
  })
})

describe('impositionCount', () => {
  it('pads booklets to a multiple of four', () => {
    expect(impositionCount(5, { ...DEFAULT_IMPOSE, mode: 'booklet' })).toEqual({ blanks: 3, sides: 4, sheets: 2 })
    expect(impositionCount(8, { ...DEFAULT_IMPOSE, mode: 'booklet' })).toEqual({ blanks: 0, sides: 4, sheets: 2 })
  })
  it('counts N-up sheets, with one sheet per page when repeating', () => {
    expect(impositionCount(9, { ...DEFAULT_IMPOSE, perSheet: 4 })).toEqual({ blanks: 0, sides: 3, sheets: 3 })
    expect(impositionCount(3, { ...DEFAULT_IMPOSE, perSheet: 8, repeat: true })).toEqual({ blanks: 0, sides: 3, sheets: 3 })
    expect(impositionCount(0, DEFAULT_IMPOSE)).toEqual({ blanks: 0, sides: 0, sheets: 0 })
  })
})

it('checks margins and gaps', () => {
  expect(spacingProblem({ margin: 0, gap: 50 })).toBeNull()
  expect(spacingProblem({ margin: -1, gap: 5 })).toBe('Margin must be between 0 and 50 mm.')
  expect(spacingProblem({ margin: 5, gap: Number.NaN })).toBe('Gap must be between 0 and 50 mm.')
})
