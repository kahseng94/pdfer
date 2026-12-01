import type { SavedSignature } from '../lib/signatureApi'
type Entry = SavedSignature & { image: Blob }
const DATABASE = 'pdfer-browser-signatures', STORE = 'signatures'
function openDB() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
async function store<T>(operation: (s: IDBObjectStore) => IDBRequest<T>, write = false) {
  const db = await openDB()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, write ? 'readwrite' : 'readonly')
      const req = operation(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req.result)
      tx.onabort = () => reject(tx.error || new Error('Signature storage was interrupted.'))
      tx.onerror = () => reject(tx.error || req.error)
    })
  } finally { db.close() }
}
export async function browserSignatures(req: Request, call: (r: Request) => Promise<Response>): Promise<Response | undefined> {
  const path = new URL(req.url).pathname
  if (path === '/api/signatures' && req.method === 'GET') {
    const entries: Entry[] = await store(s => s.getAll())
    entries.sort((a, b) => b.created_at.localeCompare(a.created_at))
    return Response.json(entries.map(({ id, name, width, height, created_at }) => ({ id, name, width, height, created_at })))
  }
  if (path === '/api/signatures' && req.method === 'POST') {
    const result = await call(req)
    if (!result.ok) return result
    const entry: SavedSignature = await result.clone().json()
    const image = await call(new Request(new URL('/api/signatures/' + entry.id + '/image', req.url), { signal: req.signal }))
    if (!image.ok) throw new Error('The generated signature image could not be saved.')
    const blob = await image.blob()
    await store(s => s.put({ ...entry, image: blob } satisfies Entry), true)
    return result
  }
  const image = /^\/api\/signatures\/([a-f\d]{32})\/image$/.exec(path)
  if (image && req.method === 'GET') {
    const entry: Entry | undefined = await store(s => s.get(image[1]))
    return entry ? new Response(entry.image, { headers: { 'Content-Type': 'image/png', 'Cache-Control':'no-store' } }) : Response.json({ detail: 'That saved signature was not found.' }, { status: 404 })
  }
  const item = /^\/api\/signatures\/([a-f\d]{32})$/.exec(path)
  if (item && req.method === 'DELETE') { await store(s => s.delete(item[1]), true); return new Response(null, { status: 204 }) }
  if (path === '/api/workspace/signatures/usage' && req.method === 'GET') {
    const entries: Entry[] = await store(s => s.getAll())
    return Response.json({ count: entries.length, bytes: entries.reduce((n, e) => n + e.image.size, 0) })
  }
  if (path === '/api/workspace/signatures' && req.method === 'DELETE') {
    if (req.headers.get('X-Pdfer-Confirm') !== 'erase-local-data') return Response.json({ detail: 'Confirm clearing local data.' }, { status: 400 })
    await store(s => s.clear(), true)
    return new Response(null, { status: 204 })
  }
}
