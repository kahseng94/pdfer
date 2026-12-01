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
  const [result, setResult] = useState<Pictures>(empty)
  const cache = useRef(new Map<string, string>())
  const signature = JSON.stringify([...new Set(urls.map(webPicture).filter((s): s is string => !!s))])
  useEffect(() => {
    const api = window.pdferDesktop
    if (!enabled || !api?.markdownPicture) { cache.current.clear(); setResult(empty()); return }
    const requested: string[] = JSON.parse(signature)
    for (const url of cache.current.keys()) if (!requested.includes(url)) cache.current.delete(url)
    let live = true, id = '', failures = 0
    setResult({ urls: new Map(cache.current), failed: 0 })
    void (async () => {
      for (const url of requested) {
        if (!live) break
        if (cache.current.has(url)) continue
        try {
          id = crypto.randomUUID()
          const data = await api.markdownPicture!(id, url)
          if (!live) break
          cache.current.set(url, data)
        } catch { if (live) failures++ }
        if (live) setResult({ urls: new Map(cache.current), failed: failures })
        id = ''
      }
    })()
    return () => { live = false; if (id) api.cancelMarkdownPicture?.(id) }
  }, [enabled, signature])
  return result
}
