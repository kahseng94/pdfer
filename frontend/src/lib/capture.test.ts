// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { withCaptureAccess } from './capture'

afterEach(() => {
  vi.unstubAllGlobals()
  delete window.pdferDesktop
})

it('revokes a native grant immediately on cancellation while the OS chooser is open', async () => {
  const release = vi.fn()
  let acquired!: () => void
  window.pdferDesktop = {
    authorizeCapture: async () => 'grant-for-test',
    releaseCapture: release,
  } as unknown as NonNullable<Window['pdferDesktop']>
  const controller = new AbortController()
  const progress = withCaptureAccess(
    ['display'],
    () =>
      new Promise<void>((resolve) => {
        acquired = resolve
      }),
    controller.signal,
  )
  await Promise.resolve()
  controller.abort()
  expect(release).toHaveBeenCalledWith('grant-for-test')
  acquired()
  await progress
})

it('skips a device request cancelled before its native grant arrives', async () => {
  const acquire = vi.fn(async () => true),
    release = vi.fn()
  let allowed!: (id: string) => void
  window.pdferDesktop = {
    authorizeCapture: () =>
      new Promise<string>((resolve) => {
        allowed = resolve
      }),
    releaseCapture: release,
  } as unknown as NonNullable<Window['pdferDesktop']>
  const controller = new AbortController()
  const pending = withCaptureAccess(['camera'], acquire, controller.signal)
  controller.abort()
  allowed('second-grant')
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(acquire).not.toHaveBeenCalled()
  expect(release).toHaveBeenCalledWith('second-grant')
})
