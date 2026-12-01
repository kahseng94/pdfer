import { useState, useEffect } from 'react'
import type { DevTool } from '../developer/types'
import {
  applyTheme,
  libraryEntries,
  nativeEntries,
  preferences,
  type Entry,
  type Library,
  type Preferences,
} from './discovery'

export function useWorkspace() {
  const [prefs, setPrefs] = useState(preferences),
    [entries, setEntries] = useState<Entry[]>(nativeEntries)
  const [errors, setErrors] = useState<string[]>([]),
    [attempt, retry] = useState(0)
  useEffect(() => {
    const request = new AbortController()
    async function index() {
      const results = await Promise.allSettled(
        (['catalog', 'developer'] as Library[]).map(async (lib) => {
          const response = await fetch('/api/' + lib + '/tools', { signal: request.signal })
          if (!response.ok) throw new Error(lib)
          return libraryEntries((await response.json()) as DevTool[], lib)
        }),
      )
      if (request.signal.aborted) return
      setEntries([...nativeEntries, ...results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))])
      setErrors(
        results.flatMap((r, i) => (r.status === 'rejected' ? [i ? 'Developer tools' : 'Tool library'] : [])),
      )
    }
    void index()
    return () => request.abort()
  }, [attempt])
  useEffect(() => {
    const change = (e: Event) => setPrefs((e as CustomEvent<Preferences>).detail ?? preferences())
    window.addEventListener('storage', change)
    window.addEventListener('pdfer-preferences', change)
    return () => {
      window.removeEventListener('storage', change)
      window.removeEventListener('pdfer-preferences', change)
    }
  }, [])
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)'),
      change = () => applyTheme(prefs.theme)
    change()
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [prefs.theme])
  return { prefs, entries, errors, retry: () => retry((n) => n + 1) }
}
