export type RecentFile = {
  id: string
  name: string
  type: string
  size: number
  modified: number
  opened: number
  tool: string
  thumbnail?: string
  copyBytes: number
  retained: boolean
}
type Stored = Omit<RecentFile, 'retained'> & { copy?: Blob }
const dbName = 'pdfer-recent-files'
const maxCopy = 25 * 1024 * 1024
const maxTotal = 100 * 1024 * 1024
const limit = 24
let generation = 0
async function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1)
    req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'id' })
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close()
      resolve(req.result)
    }
    req.onerror = () => reject(req.error)
  })
}
async function transaction<T>(
  mode: IDBTransactionMode,
  work: (s: IDBObjectStore, done: (v: T) => void) => void,
): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('files', mode)
      let result: T
      tx.oncomplete = () => resolve(result)
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Could not update recent files.'))
      work(tx.objectStore('files'), (v) => {
        result = v
      })
    })
  } finally {
    db.close()
  }
}
export async function listRecent(): Promise<RecentFile[]> {
  return transaction('readonly', (s, done) => {
    const r = s.getAll()
    r.onsuccess = () =>
      done(
        (r.result as Stored[])
          .map(({ copy, ...meta }) => ({ ...meta, retained: !!copy }))
          .sort((a, b) => b.opened - a.opened),
      )
  })
}
export function reopen(id: string): Promise<File | undefined> {
  return transaction('readonly', (s, done) => {
    const r = s.get(id)
    r.onsuccess = () => {
      const v: Stored | undefined = r.result
      done(v?.copy ? new File([v.copy], v.name, { type: v.type, lastModified: v.modified }) : undefined)
    }
  })
}
async function thumbnail(file: File) {
  if ((file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) && file.size <= 8 * 1024 * 1024) {
    try {
      return await (await import('../lib/pdf')).recentPdfCover(file)
    } catch {
      return
    }
  }
  if (
    !/^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(file.type) ||
    file.size > maxCopy ||
    !globalThis.createImageBitmap
  )
    return
  try {
    const image = await createImageBitmap(file, { resizeWidth: 80, resizeQuality: 'low' })
    try {
      const scale = Math.min(80 / image.width, 64 / image.height, 1),
        canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/webp', 0.65)
    } finally {
      image.close()
    }
  } catch {
    return
  }
}
export async function remember(file: File, tool: string, retain: boolean) {
  const epoch = generation,
    opened = Date.now()
  const preview = await thumbnail(file)
  if (generation !== epoch) return
  // File names can repeat. Preserve separate versions and reopens of the same version.
  const id = JSON.stringify([file.name, file.size, file.lastModified, file.type])
  const copy = retain && file.size <= maxCopy ? file.slice() : undefined
  await transaction<void>('readwrite', (s, done) => {
    const r = s.getAll()
    r.onsuccess = () => {
      if (generation !== epoch) return
      const existing = r.result as Stored[]
      if (existing.some((row) => row.id === id && row.opened > opened)) {
        done()
        return
      }
      const next: Stored = {
        id,
        name: file.name,
        size: file.size,
        type: file.type,
        modified: file.lastModified,
        opened,
        tool,
        thumbnail: preview,
        copyBytes: copy?.size ?? 0,
        copy,
      }
      const all = [next, ...existing.filter((x) => x.id !== id)].sort((a, b) => b.opened - a.opened)
      let bytes = 0
      all.forEach((row, i) => {
        if (i >= limit) {
          s.delete(row.id)
          return
        }
        if (bytes + row.copyBytes > maxTotal) {
          delete row.copy
          row.copyBytes = 0
        }
        bytes += row.copyBytes
        s.put(row)
      })
      done()
    }
  })
  window.dispatchEvent(new Event('pdfer-recent'))
}
export async function clearRecent(copiesOnly = false) {
  generation++
  await transaction<void>('readwrite', (s, done) => {
    if (!copiesOnly) s.clear()
    else {
      const r = s.openCursor()
      r.onsuccess = () => {
        const c = r.result
        if (c) {
          const row = c.value as Stored
          delete row.copy
          row.copyBytes = 0
          c.update(row)
          c.continue()
        }
      }
    }
    done()
  })
  window.dispatchEvent(new Event('pdfer-recent'))
}
