self.onmessage = (event: MessageEvent<{ id: string; values: Record<string, string> }>) => {
  try {
    const { id, values: v } = event.data
    if (v.input.length > 1000000) throw new Error('Use a sample of at most one million characters.')
    if (id === 'regex-escape') {
      self.postMessage({ text: v.input.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&') })
      return
    }
    const re = new RegExp(v.pattern, v.flags)
    if (id === 'regex-splitter') {
      const parts = v.input.split(re, 10001)
      if (parts.length > 10000) throw new Error('More than 10,000 segments.')
      self.postMessage({ text: JSON.stringify(parts, null, 2) })
      return
    }
    const scan = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')
    const rows: (string | number)[][] = [],
      values: string[] = []
    for (const match of v.input.matchAll(scan)) {
      if (rows.length >= 10000) throw new Error('More than 10,000 matches. Narrow the pattern.')
      rows.push([match.index, match[0], JSON.stringify(match.slice(1)), JSON.stringify(match.groups ?? {})])
      if (id === 'regex-match-extractor') {
        const k = v.capture.trim()
        const value = /^\d+$/.test(k) ? match[Number(k)] : match.groups?.[k]
        if (
          value === undefined &&
          (/^\d+$/.test(k) ? Number(k) >= match.length : !Object.hasOwn(match.groups ?? {}, k))
        )
          throw new Error('That capture does not exist.')
        values.push(value ?? '')
      }
      if (!re.global && id === 'regex-tester') break
    }
    self.postMessage(
      id === 'regex-match-extractor'
        ? { text: values.join('\n') }
        : {
            columns: ['Offset', 'Match', 'Captures', 'Named captures'],
            rows,
            text: v.input.replace(re, v.replacement),
          },
    )
  } catch (error) {
    self.postMessage({ error: (error as Error).message })
  }
}
export {}
