// Settings for printing several pages per sheet, or a folded booklet. The backend validates them again.

export type ImposeMode = 'nup' | 'booklet'
export type PerSheet = 2 | 4 | 6 | 8 | 9 | 16
export type ImposePaper = 'source' | 'a5' | 'a4' | 'a3' | 'letter' | 'legal' | 'tabloid'
export type ImposeSettings = {
  mode: ImposeMode
  perSheet: PerSheet
  paper: ImposePaper
  orientation: 'auto' | 'portrait' | 'landscape'
  order: 'across' | 'down'
  /** N-up: rows run right to left. Booklet: bound on the right. */
  rtl: boolean
  /** Millimetres. */
  margin: number
  gap: number
  borders: boolean
  /** N-up: each sheet holds copies of one page. */
  repeat: boolean
  /** Booklet: turn the backs for printers that flip on the long edge. */
  longEdge: boolean
  pages: string
}

export const PER_SHEET: PerSheet[] = [2, 4, 6, 8, 9, 16]
export const MAX_SPACING_MM = 50
export const PAPERS: { value: ImposePaper; label: string }[] = [
  { value: 'source', label: 'Same size as the first page' },
  { value: 'a5', label: 'A5 · 148 × 210 mm' },
  { value: 'a4', label: 'A4 · 210 × 297 mm' },
  { value: 'a3', label: 'A3 · 297 × 420 mm' },
  { value: 'letter', label: 'Letter · 8.5 × 11 in' },
  { value: 'legal', label: 'Legal · 8.5 × 14 in' },
  { value: 'tabloid', label: 'Tabloid · 11 × 17 in' },
]

export const DEFAULT_IMPOSE: ImposeSettings = {
  mode: 'nup', perSheet: 2, paper: 'source', orientation: 'auto', order: 'across', rtl: false,
  margin: 5, gap: 5, borders: false, repeat: false, longEdge: false, pages: '',
}

/** Why the margin or gap can't be used, or null. */
export function spacingProblem(settings: Pick<ImposeSettings, 'margin' | 'gap'>): string | null {
  for (const [label, value] of [['Margin', settings.margin], ['Gap', settings.gap]] as const) {
    if (!Number.isFinite(value) || value < 0 || value > MAX_SPACING_MM) return `${label} must be between 0 and ${MAX_SPACING_MM} mm.`
  }
  return null
}

/**
 * How `pages` chosen pages print: the blank pages a booklet adds to reach a
 * multiple of four, the printed sides, and the sheets of paper.
 */
export function impositionCount(pages: number, settings: Pick<ImposeSettings, 'mode' | 'perSheet' | 'repeat'>) {
  if (pages <= 0) return { blanks: 0, sides: 0, sheets: 0 }
  if (settings.mode === 'booklet') {
    const blanks = (4 - (pages % 4)) % 4
    const sheets = (pages + blanks) / 4
    return { blanks, sides: sheets * 2, sheets }
  }
  const sides = settings.repeat ? pages : Math.ceil(pages / settings.perSheet)
  return { blanks: 0, sides, sheets: sides }
}

/**
 * The 1-based (left, right) pages on each printed side of a booklet of
 * `count` pages (a multiple of four), front then back of each sheet. Pages
 * past the chosen ones are blank.
 */
export function bookletSides(count: number, rtl = false): [number, number][] {
  const sides: [number, number][] = []
  for (let sheet = 0; sheet < count / 4; sheet++) {
    for (const [left, right] of [[count - 2 * sheet, 2 * sheet + 1], [2 * sheet + 2, count - 1 - 2 * sheet]]) {
      sides.push(rtl ? [right, left] : [left, right])
    }
  }
  return sides
}
