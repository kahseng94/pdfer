import type { CaptureKind } from './desktop'

/** Call from a user gesture and request only the streams the operation will consume. */
export async function withCaptureAccess<T>(
  kinds: CaptureKind[],
  acquire: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted()
  const desktop = window.pdferDesktop
  if (!desktop?.authorizeCapture) return acquire()
  const grant = await desktop.authorizeCapture(kinds)
  const release = () => desktop.releaseCapture?.(grant)
  signal?.addEventListener('abort', release, { once: true })
  try {
    signal?.throwIfAborted()
    return await acquire()
  } finally {
    signal?.removeEventListener('abort', release)
    release()
  }
}
