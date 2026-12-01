import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, FIELD } from '../../../components/ui'
import { sandbox } from './sandbox'
function printable(html: string, css: string) {
  // Parse in a template's inert document before adding any content to the isolated frame.
  const root = document.createElement('template').content.ownerDocument.createElement('html')
  root.innerHTML = html
  for (const el of root.querySelectorAll(
    'script,iframe,frame,object,embed,meta,link,base,template,noscript,foreignObject',
  ))
    el.remove()
  for (const el of root.querySelectorAll('*'))
    for (const a of Array.from(el.attributes)) {
      if (
        /^on/i.test(a.name) ||
        [
          'href',
          'xlink:href',
          'action',
          'formaction',
          'srcset',
          'srcdoc',
          'ping',
          'poster',
          'background',
        ].includes(a.name) ||
        (a.name === 'src' && !/^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(a.value))
      )
        el.removeAttribute(a.name)
    }
  const policy =
    "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'"
  return (
    '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><style>body{font:16px system-ui;margin:16px}' +
    css.replace(/<\/style/gi, '\\3c /style') +
    '</style>' +
    (root.querySelector('head')?.innerHTML ?? '') +
    '</head><body>' +
    (root.querySelector('body')?.innerHTML ?? root.innerHTML) +
    '</body></html>'
  )
}
function Playground({ js, active }: { js: boolean; active: boolean }) {
  const [html, setHtml] = useState(
    js ? '<button id="count">Count 0</button>' : '<p class="message">Hello from CSS</p>',
  )
  const [css, setCss] = useState('.message, button { color: #245c53; font: 600 24px system-ui; }')
  const [code, setCode] = useState(
    "let count = 0;\nconst button = document.querySelector('#count');\nbutton.addEventListener('click', () => { button.textContent = 'Count ' + ++count; });",
  )
  const [snapshot, setSnapshot] = useState('')
  const [logs, setLogs] = useState('')
  const [error, setError] = useState('')
  const worker = useRef<Worker | null>(null)
  const timer = useRef<number | undefined>(undefined)
  function stop() {
    worker.current?.terminate()
    worker.current = null
    clearTimeout(timer.current)
  }
  useEffect(() => {
    if (!active) stop()
    return stop
  }, [active])
  const doc = useMemo(() => printable(js ? snapshot : html, css), [js, snapshot, html, css])
  function run() {
    stop()
    setError('')
    setLogs('')
    setSnapshot('')
    const w = sandbox()
    worker.current = w
    timer.current = window.setTimeout(() => {
      stop()
      setError('Execution time limit reached.')
    }, 10000)
    w.onerror = (e) => {
      stop()
      setError(e.message || 'Could not start the interpreter.')
    }
    w.onmessage = (e) => {
      clearTimeout(timer.current)
      if (e.data.error) {
        setError(e.data.error)
        stop()
        return
      }
      setSnapshot(e.data.html)
      setLogs(e.data.logs.join('\n'))
    }
    const full = /<html[\s>]/i.test(html) ? html : '<html><head></head><body>' + html + '</body></html>'
    w.postMessage({ op: 'run', html: full, code })
  }
  function wire(frame: HTMLIFrameElement) {
    const doc = frame.contentDocument
    if (!doc) return
    doc.addEventListener('submit', (e) => e.preventDefault())
    if (!js) return
    for (const kind of ['click', 'change', 'input']) {
      doc.addEventListener(kind, (event) => {
        const el = event.target as HTMLInputElement | null
        const n = el?.closest?.('[data-preview-node]')?.getAttribute('data-preview-node')
        if (n == null || !worker.current) return
        worker.current.postMessage({
          op: 'event',
          kind,
          node: Number(n),
          value: el && 'value' in el ? el.value : undefined,
          checked: el && 'checked' in el ? el.checked : undefined,
        })
      })
    }
  }
  return (
    <div className="space-y-3">
      {[['HTML', html, setHtml], ['CSS', css, setCss], ...(js ? [['JavaScript', code, setCode]] : [])].map(
        ([k, v, change]) => (
          <label className="block text-sm" key={String(k)}>
            {String(k)}
            <textarea
              className={FIELD + ' block min-h-24 w-full font-mono'}
              value={String(v)}
              onChange={(e) => (change as (s: string) => void)(e.target.value)}
              spellCheck={false}
            />
          </label>
        ),
      )}
      {js && <Button onClick={run}>Run preview</Button>}
      {error && <p role="alert">{error}</p>}
      <iframe
        title="Local preview"
        sandbox="allow-same-origin"
        srcDoc={doc}
        onLoad={(e) => wire(e.currentTarget)}
        className="h-64 w-full rounded-lg border bg-white"
      />
      {logs && (
        <pre aria-label="Console" className="overflow-auto whitespace-pre-wrap">
          {logs}
        </pre>
      )}
    </div>
  )
}
export function HtmlPlayground({ active }: { active: boolean }) {
  return <Playground js active={active} />
}
export function CssPlayground({ active }: { active: boolean }) {
  return <Playground js={false} active={active} />
}
