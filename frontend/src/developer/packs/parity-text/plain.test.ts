// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { renderMarkdown } from '../../../lib/markdown'
import { counts, editLines, extracts, stripMarkup } from './plain'
import { localPictureKey, webPicture } from './pictures'

it('cleans raw arbitrary lines together and supports all three sorting modes', () => {
  const raw = ' Z10,"hi" \r\n\r\n Z2,"hi"\r\n z2,"HI" '
  expect(editLines('text-cleaner', { trim:'Yes', empty:'Yes', dedupe:'Yes', case:'Ignore case', order:'Natural' }, raw)).toBe('Z2,"hi"\r\nZ10,"hi"')
  expect(editLines('sort-lines', { order:'Length', direction:'Descending' }, 'a\nccc\nbb\n')).toBe('ccc\nbb\na\n')
  expect(editLines('sort-lines', { order:'Alphabetical' }, 'z10\nz2')).toBe('z10\nz2')
  expect(editLines('remove-empty-lines', {}, ' a \r\n\t \r\n b\r\n')).toBe(' a \r\n b\r\n')
  expect(editLines('trim-whitespace', {}, ' a \n\t\n b ')).toBe('a\n\nb')
})
it('reports text metrics, UTF-8, blank lines and adjustable reading and speaking times', () => {
  const v = { reading:'120', speaking:'60' }
  const text = 'One two.\r\nThree!\r\n\r\nLast.'
  expect(counts('text-analyzer', text, v).rows).toEqual(expect.arrayContaining([['Words', 4], ['Sentences', 3], ['Paragraphs', 2], ['Reading time (120 WPM)', '0 min 2 sec'], ['Speaking time (60 WPM)', '0 min 4 sec']]))
  expect(counts('line-counter', text, v).rows).toContainEqual(['Blank lines', 1])
  expect(counts('line-counter', text, v).rows).toContainEqual(['Longest line (characters)', 8])
  expect(counts('character-counter', 'A 😀', v).rows).toEqual([['Characters', 3], ['Characters excluding whitespace', 2], ['UTF-8 bytes', 6]])
})
it('extracts raw code and URLs with balanced punctuation, emails and Unicode hashtags', () => {
  expect(extracts('extract-urls', '`https://e.test/f(x)` (https://b.test/z).', 'Keep all')).toBe('https://e.test/f(x)\nhttps://b.test/z')
  expect(extracts('extract-emails', '<a@example.test> a@example.test', 'Unique only')).toBe('a@example.test')
  expect(extracts('extract-hashtags', 'Z #Café #CAFÉ and #山', 'Unique only')).toBe('#Café\n#山')
})
it('converts inert HTML with decoded entities and preserves block breaks', () => {
  expect(stripMarkup('<p>A &amp; <strong>B</strong></p><script>bad()</script><p>C<br>D</p>')).toBe('A & B\nC\nD')
})
it('keeps image references inert until opted in, then displays only approved sources', () => {
  const md = '![One](https://example.test/p.png) ![Two](assets/two.png) ![Bad](file:///private)'
  const box = document.createElement('div')
  box.innerHTML = renderMarkdown(md).html
  expect(box.querySelectorAll('img')).toHaveLength(0)
  box.innerHTML = renderMarkdown(md, url => webPicture(url) || (localPictureKey(url) === 'assets/two.png' ? 'blob:unit-test' : undefined)).html
  expect(Array.from(box.querySelectorAll('img'), e => e.getAttribute('src'))).toEqual(['https://example.test/p.png', 'blob:unit-test'])
  expect(box.querySelector('img')?.getAttribute('referrerpolicy')).toBe('no-referrer')
  expect(webPicture('https://pass@example.test/private')).toBeUndefined()
})
