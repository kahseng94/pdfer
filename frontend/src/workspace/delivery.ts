export type ToolRequest = { slug: string; sequence: number; file?: File }
export function fileMatches(accept: string, file: File) {
  return (
    !accept ||
    accept.split(',').some((raw) => {
      const item = raw.trim().toLowerCase()
      return (
        item === '*' ||
        item === '*/*' ||
        (item.startsWith('.')
          ? file.name.toLowerCase().endsWith(item)
          : item.endsWith('/*')
            ? file.type.toLowerCase().startsWith(item.slice(0, -1))
            : file.type.toLowerCase() === item)
      )
    })
  )
}
function target(container: HTMLElement, file: File) {
  const input = Array.from(container.querySelectorAll<HTMLInputElement>('input[type=file]')).find(
    (el) => !el.disabled && !el.parentElement?.closest('[hidden]') && fileMatches(el.accept, file),
  )
  if (input) return input
  if (
    file.size > 8 * 1024 * 1024 ||
    !(/^text\//.test(file.type) || /\.(txt|md|json|csv|tsv|xml|html|log)$/i.test(file.name))
  )
    return
  return Array.from(
    container.querySelectorAll<HTMLTextAreaElement>('textarea:not([readonly]):not([disabled])'),
  ).find((el) => !el.parentElement?.closest('[hidden]'))
}

// Lazy panels and panels with server-defined controls can mount their picker after navigation.
function waitForControl(container: HTMLElement, file: File, signal: AbortSignal) {
  return new Promise<HTMLInputElement | HTMLTextAreaElement>((resolve, reject) => {
    const observer = new MutationObserver(check)
    const timeout = window.setTimeout(
      () => finish(undefined, new Error('Use this tool’s file chooser to open ' + file.name + '.')),
      15000,
    )
    function finish(el?: HTMLInputElement | HTMLTextAreaElement, reason?: unknown) {
      observer.disconnect()
      window.clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      if (el) resolve(el)
      else reject(reason)
    }
    function abort() {
      finish(undefined, signal.reason)
    }
    function check() {
      const el = target(container, file)
      if (el) finish(el)
    }
    if (signal.aborted) {
      abort()
      return
    }
    observer.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'accept', 'hidden'],
    })
    signal.addEventListener('abort', abort, { once: true })
    check()
  })
}

export async function deliverToPanel(container: HTMLElement, file: File, signal: AbortSignal) {
  const control = await waitForControl(container, file, signal)
  signal.throwIfAborted()
  if (control instanceof HTMLInputElement) {
    const transfer = new DataTransfer()
    transfer.items.add(file)
    control.files = transfer.files
    control.dispatchEvent(new Event('change', { bubbles: true }))
  } else {
    const value = await file.text()
    signal.throwIfAborted()
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(control, value)
    control.dispatchEvent(new Event('input', { bubbles: true }))
  }
}
