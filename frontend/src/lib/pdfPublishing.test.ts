// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { htmlFile, textStatistics, type PageText } from './pdfText'
import { displayHtml, prepareHtml } from './printHtml'
import { DEFAULT_NUMBERS, numberText } from './stamps'
import { normalizeWorkflowSteps } from './workflowPresets'

const page = (number: number, text: string): PageText => ({
  page: number, text, runs: [], content: { items: [], styles: {}, lang: null },
})

it('counts per-page Unicode text and estimates reading time, including empty pages', () => {
  const result = textStatistics([page(1, 'Two words 🐈'), page(2, '')])
  expect(result).toEqual([
    { page: 1, words: 2, characters: 11, seconds: 0.6 },
    { page: 2, words: 0, characters: 0, seconds: 0 },
  ])
})

it('exports only selected pages as escaped semantic HTML', async () => {
  const file = htmlFile('Notes & quotes.pdf', [page(1, 'omit'), page(2, '<table> & notes\nline\n\nnext')], [2], true)
  const doc = new DOMParser().parseFromString(await file.text(), 'text/html')
  expect(file.name).toBe('Notes & quotes.html')
  expect(doc.title).toBe('Notes & quotes')
  expect(doc.querySelector('table')).toBeNull()
  expect(doc.querySelector('h2')?.textContent).toBe('Page 2')
  expect(doc.querySelectorAll('section p')).toHaveLength(2)
  expect(doc.querySelector('br')).not.toBeNull()
  expect(doc.body.textContent).toContain('<table> & notes')
  expect(doc.body.textContent).not.toContain('omit')
})

describe('printable HTML', () => {
  it('keeps document structure and safe formatting in an isolated preview', () => {
    const prepared = prepareHtml('<html><head><title>Quarterly report</title></head><body><h1>Sales</h1><table><tr><td colspan="2">North</td></tr></table></body></html>', 'input.html')
    expect(prepared.title).toBe('Quarterly report')
    const root = displayHtml(document.createElement('div'), prepared)
    expect(root.querySelector('h1')?.textContent).toBe('Sales')
    expect(root.querySelector('td')?.getAttribute('colspan')).toBe('2')
  })

  it('excludes scripts, forms, remote pictures and frames while keeping image descriptions', () => {
    const prepared = prepareHtml('<script>0</script><iframe></iframe><form><input></form><p>A map <img alt="of the coast" src="https://example.invalid/map.png"></p>', 'map.html')
    expect(prepared.content.querySelector('script, iframe, form, input, img')).toBeNull()
    expect(prepared.content.textContent).toContain('A map of the coast')
    expect(() => prepareHtml('<script>0</script>', 'empty.html')).toThrow('printable')
  })
})

it('retains Bates settings in saved workflows and counts beyond the padding width', () => {
  const settings = { ...DEFAULT_NUMBERS, format: 'bates' as const, prefix: 'CASE-', digits: 2, start: 99 }
  const [step] = normalizeWorkflowSteps([{ id: 'step-1', type: 'numbers', pages: 'all', settings }])
  expect(step.type === 'numbers' && step.settings).toEqual(settings)
  expect(numberText(settings, 2, 1, 2, 2)).toBe('CASE-100')
})
