import { describe, expect, it } from 'vitest'
import { addedProblem, countLabel, DEFAULT_SANITIZE, parseSanitizeReport, type SanitizeCounts } from './hiddenData'

const counts = (n: number): SanitizeCounts => ({ scripts: n, external: n, links: n, attachments: n, comments: n, metadata: n })
const file = (name: string, size: number) => ({ id: name, description: '', file: { name, size } as File })

it('removes the risky kinds by default and keeps links and comments', () => {
  expect(DEFAULT_SANITIZE).toEqual(['scripts', 'external', 'attachments', 'metadata'])
})

it('names counts in the singular and plural', () => {
  expect(countLabel('scripts', 1)).toBe('1 script or automatic action')
  expect(countLabel('links', 3)).toBe('3 web links')
  expect(countLabel('metadata', 0)).toBe('0 metadata items')
})

describe('parseSanitizeReport', () => {
  it('accepts complete before and after counts only', () => {
    expect(parseSanitizeReport(JSON.stringify({ before: counts(2), after: counts(0) }))).toEqual({ before: counts(2), after: counts(0) })
    expect(parseSanitizeReport(JSON.stringify({ before: counts(2), after: { scripts: 0 } }))).toBeNull()
    expect(parseSanitizeReport('{')).toBeNull()
    expect(parseSanitizeReport(null)).toBeNull()
  })
})

it('limits what can be attached at once', () => {
  expect(addedProblem([file('a.txt', 10)])).toBeNull()
  expect(addedProblem([file('big.iso', 100 * 1024 * 1024 + 1)])).toBe('big.iso is larger than 100 MB.')
  expect(addedProblem(Array.from({ length: 3 }, (_, i) => file(`${i}.bin`, 90 * 1024 * 1024)))).toBe('Attach at most 250 MB of files at a time.')
  expect(addedProblem(Array.from({ length: 51 }, (_, i) => file(`${i}.txt`, 1)))).toBe('Attach at most 50 files at a time.')
})
