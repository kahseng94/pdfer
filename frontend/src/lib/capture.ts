import type { CaptureKind } from './desktop'

/** Call from a user gesture and request only the streams the operation will consume. */
export async function withCaptureAccess<T>(kinds: CaptureKind[], acquire: () => Promise<T>): Promise<T> {
  const desktop = window.pdferDesktop
  if (!desktop?.authorizeCapture) return acquire()
  const grant = await desktop.authorizeCapture(kinds)
  try {
    return await acquire()
  } finally {
    desktop.releaseCapture?.(grant)
  }
}
