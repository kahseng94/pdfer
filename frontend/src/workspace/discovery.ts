import type { DevTool } from '../developer/types'
import { FILE_KINDS } from '../lib/files'
import { TOOL_DETAILS } from '../lib/toolNavigation'
import { TOOLS, type ToolId } from '../lib/tools'

export type Library = 'catalog' | 'developer'
export type Entry = {
  key: string
  title: string
  group: string
  description: string
  screen: ToolId
  slug?: string
  accepts: string[]
  text: boolean
}
export type Usage = { key: string; at: number; count: number }
export type Preferences = {
  favorites: string[]
  history: Usage[]
  theme: 'System' | 'Light' | 'Dark'
  retain: boolean
}
const prefsKey = 'pdfer.workspace.v1'
const initial: Preferences = { favorites: [], history: [], theme: 'System', retain: false }
export function preferences(): Preferences {
  try {
    const v = JSON.parse(localStorage.getItem(prefsKey) ?? 'null')
    if (!v) return { ...initial }
    return {
      favorites: Array.isArray(v.favorites) ? v.favorites.filter((x: unknown) => typeof x === 'string') : [],
      history: Array.isArray(v.history)
        ? v.history.filter(
            (x: Usage) => x && typeof x.key === 'string' && Number.isFinite(x.at) && Number.isFinite(x.count),
          )
        : [],
      theme: ['System', 'Dark', 'Light'].includes(v.theme) ? v.theme : 'System',
      retain: v.retain === true,
    }
  } catch {
    return { ...initial }
  }
}
export function changePreferences(fn: (p: Preferences) => Preferences) {
  const next = fn(preferences())
  try {
    localStorage.setItem(prefsKey, JSON.stringify(next))
  } catch {
    /* Private browsing can limit persistence. */
  }
  window.dispatchEvent(new CustomEvent('pdfer-preferences', { detail: next }))
}
export function record(key: string) {
  if (key === 'native:home') return
  changePreferences((p) => ({
    ...p,
    history: [
      { key, at: Date.now(), count: (p.history.find((h) => h.key === key)?.count ?? 0) + 1 },
      ...p.history.filter((h) => h.key !== key),
    ],
  }))
}
export const nativeEntries = TOOLS.filter((t) => !['home', 'developer', 'catalog'].includes(t.id)).map(
  (t): Entry => ({
    key: 'native:' + t.id,
    title: TOOL_DETAILS[t.id].title,
    description: TOOL_DETAILS[t.id].description,
    group: 'Workspace tools',
    screen: t.id,
    accepts: t.takes ? FILE_KINDS[t.takes].accept.split(',') : [],
    text: false,
  }),
)
export function libraryEntries(tools: DevTool[], library: Library): Entry[] {
  return tools.map((t) => ({
    key: library + ':' + t.id,
    title: t.name,
    group: t.group,
    description: t.hint,
    screen: library,
    slug: t.id,
    text:
      t.fields.some((f) => f.kind === 'textarea') &&
      !t.fields.some((f) => ['file', 'files', 'directory'].includes(f.kind)),
    accepts: t.fields
      .filter((f) => ['file', 'files'].includes(f.kind))
      .flatMap((f) =>
        f.accept
          ? f.accept
              .toLowerCase()
              .split(',')
              .map((x) => x.trim())
          : ['*'],
      ),
  }))
}
export const filters: Record<string, RegExp> = {
  PDF: /pdf/,
  Image: /image|\.(?:png|jpe?g|webp|gif|heic|avif|svg|tiff?)\b/,
  Spreadsheet: /spreadsheet|excel|csv|tab-separated|\.tsv|\.xls|\.ods/,
  Document: /word|powerpoint|\.doc|\.ppt|\.od[tp]|\.rtf|markdown|\.md\b/,
  Audio: /audio|\.mp3|\.wav|\.aac/,
  Video: /video|\.mp4|\.mkv|\.mov|\.webm/,
  Archive: /zip|tar|gzip|\.7z|\.rar/,
  Text: /text|\.txt|\.json|\.xml|\.html|\.md\b/,
}
export function accepts(file: File, entry: Entry) {
  const name = file.name.toLowerCase(),
    mime = file.type.toLowerCase()
  return entry.accepts.some(
    (a) =>
      a === '*' ||
      a === '*/*' ||
      (a.startsWith('.')
        ? name.endsWith(a)
        : a.endsWith('/*')
          ? mime.startsWith(a.slice(0, -1))
          : mime === a),
  )
}
export function discover(entries: Entry[], query: string, type: string, order: string, usage: Usage[]) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = entries.filter(
    (e) =>
      (!type || (type === 'Text' && e.text) || e.accepts.some((a) => a === '*' || filters[type]?.test(a))) &&
      terms.every((part) =>
        (e.title + ' ' + e.slug + ' ' + e.group + ' ' + e.description).toLowerCase().includes(part),
      ),
  )
  const byKey = new Map(usage.map((h) => [h.key, h]))
  const score = (e: Entry) =>
    order === 'Popular'
      ? (byKey.get(e.key)?.count ?? 0)
      : order === 'Recent'
        ? (byKey.get(e.key)?.at ?? 0)
        : 0
  const titleMatch = (e: Entry) => (terms.length && e.title.toLowerCase().startsWith(terms.join(' ')) ? 1 : 0)
  return matches.sort(
    (a, b) => titleMatch(b) - titleMatch(a) || score(b) - score(a) || a.title.localeCompare(b.title),
  )
}
export function applyTheme(theme: Preferences['theme']) {
  const dark =
    theme === 'Dark' || (theme === 'System' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
}
