import { expect, it } from 'vitest'
import { runners } from './client'

it('formats headings and lists while keeping fenced source intact', async () => {
  const source = '#   Heading\n\n*   item\n\n~~~text\n# verbatim   text\n~~~\n'
  const out = await runners['markdown-formatter'](
    { input: source, bullets: '2 spaces', wrap: 'Preserve', width: '80' },
    [],
    new AbortController().signal,
  )
  expect(out.text).toContain('# Heading')
  expect(out.text).toContain('- item')
  expect(out.text).toContain('# verbatim   text')
  await expect(
    runners['markdown-formatter'](
      { input: '', bullets: '2 spaces', wrap: 'Preserve', width: '0' },
      [],
      new AbortController().signal,
    ),
  ).rejects.toThrow('width')
})
