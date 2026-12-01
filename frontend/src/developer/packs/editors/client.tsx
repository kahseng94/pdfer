import { sandbox } from './sandbox'
import { CssPlayground, HtmlPlayground } from './Playground'
import type { Runner, DevOutput } from '../../types'

function job(
  factory: () => Worker,
  message: unknown,
  signal: AbortSignal,
  timeout: number,
): Promise<DevOutput> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const worker = factory()
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      worker.terminate()
    }
    const abort = () => {
      finish()
      reject(new DOMException('Cancelled', 'AbortError'))
    }
    const timer = setTimeout(() => {
      finish()
      reject(new Error('Execution time limit reached.'))
    }, timeout)
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = (e) => {
      finish()
      if (e.data.error) reject(new Error(e.data.error))
      else resolve(e.data)
    }
    worker.onerror = (e) => {
      finish()
      reject(new Error(e.message || 'Worker failed.'))
    }
    worker.postMessage(message)
  })
}
export const runners: Record<string, Runner> = {
  'javascript-playground': (v, _files, signal) => job(sandbox, { op: 'run', code: v.input }, signal, 10000),
}
for (const id of ['regex-tester', 'regex-splitter', 'regex-match-extractor', 'regex-escape']) {
  runners[id] = (v, _files, signal) =>
    job(
      () => new Worker(new URL('./regex.worker.ts', import.meta.url), { type: 'module' }),
      { id, values: v },
      signal,
      1800,
    )
}
for (const kind of ['html', 'css'] as const) {
  runners[kind + '-formatter'] = async (v) => {
    const { format } = await import('prettier/standalone')
    const plugin =
      kind === 'html' ? await import('prettier/plugins/html') : await import('prettier/plugins/postcss')
    return {
      text: await format(v.input, {
        parser: kind,
        plugins: [plugin],
        tabWidth: Number(v.indent),
        printWidth: 100,
      }),
    }
  }
}

export const panels = { 'html-playground': HtmlPlayground, 'css-playground': CssPlayground }
