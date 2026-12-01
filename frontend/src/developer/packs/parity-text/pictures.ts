import { useEffect, useRef, useState } from 'react'

export function webPicture(source: string) {
  try {
    const url = new URL(source)
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}
export function localPictureKey(source: string) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/|\\)/i.test(source)) return ''
  try { return decodeURIComponent(source.split(/[?#]/)[0]).replace(/^\.\//, '') } catch { return '' }
}

type Pictures = { urls: Map<string, string>; failed: number }
const empty = (): Pictures => ({ urls: new Map(), failed: 0 })
/** Native windows retain their global request policy. Only this opt-in preview fetches remote raster pictures. */
export function useDesktopPictures(enabled: boolean, urls: string[]) {
  const api = window.pdferDesktop
  const signature = enabled && api?.markdownPicture
    ? JSON.stringify([...new Set(urls.map(webPicture).filter((s): s is string => !!s))]) : ''
  const [result, setResult] = useState(() => ({ ...empty(), signature }))
  const cache = useRef(new Map<string, string>())
  if (result.signature !== signature) {
    const requested = new Set<string>(signature ? JSON.parse(signature) : [])
    const retained = new Map([...result.urls].filter(([url]) => requested.has(url)))
    setResult({ signature, urls: retained, failed: 0 })
  }
  useEffect(() => {
    const cached = cache.current
    if (!signature || !api?.markdownPicture) { cached.clear(); return }
    const requested: string[] = JSON.parse(signature)
    for (const url of cached.keys()) if (!requested.includes(url)) cached.delete(url)
    let live = true, id = '', failures = 0
    void (async () => {
      for (const url of requested) {
        if (!live) break
        if (cached.has(url)) continue
        try {
          id = crypto.randomUUID()
          const data = await api.markdownPicture!(id, url)
          if (!live) break
          cached.set(url, data)
        } catch { if (live) failures++ }
        if (live) setResult({ signature, urls: new Map(cached), failed: failures })
        id = ''
      }
    })()
    return () => { live = false; if (id) api.cancelMarkdownPicture?.(id) }
  }, [api, signature])
  return result
}
