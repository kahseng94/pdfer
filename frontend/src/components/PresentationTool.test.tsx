// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { PresentationTool } from './PresentationTool'

vi.mock('../lib/usePdfTask', () => ({
  usePdfTask: () => ({ file: { name: 'slides.pdf' }, doc: { numPages: 2, getPage: async () => ({ getViewport: () => ({ width: 100, height: 75 }) }) } }),
}))
vi.mock('../lib/usePageCanvas', () => ({ usePageCanvas: () => ({ canvas: { current: null }, ready: true, error: null }) }))

it('honors End during the asynchronous transition into native fullscreen', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const previous = Object.getOwnPropertyDescriptor(document, 'fullscreenElement')
  const previousExit = Object.getOwnPropertyDescriptor(document, 'exitFullscreen')
  let fullscreen: Element | null = null
  let complete!: () => void
  const leave = vi.fn(async () => { fullscreen = null })
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: leave })
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreen })
  try {
    await act(async () => root.render(<PresentationTool active />))
    const stage = container.querySelector<HTMLElement>('[aria-label="PDF slides"]')!
    stage.requestFullscreen = () => new Promise<void>((resolve) => { complete = () => { fullscreen = stage; resolve() } })
    const button = (label: string) => Array.from(container.querySelectorAll('button')).find((entry) => entry.textContent === label)
    await act(async () => button('Start presentation')!.click())
    await act(async () => button('End presentation')!.click())
    expect(leave).not.toHaveBeenCalled()
    await act(async () => complete())
    expect(leave).toHaveBeenCalledOnce()
    expect(fullscreen).toBeNull()
    expect(button('End presentation')).toBeUndefined()
  } finally {
    await act(async () => root.unmount())
    container.remove()
    if (previousExit) Object.defineProperty(document, 'exitFullscreen', previousExit)
    else Reflect.deleteProperty(document, 'exitFullscreen')
    if (previous) Object.defineProperty(document, 'fullscreenElement', previous)
    else Reflect.deleteProperty(document, 'fullscreenElement')
    vi.unstubAllGlobals()
  }
})
