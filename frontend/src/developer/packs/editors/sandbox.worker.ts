import variant from '@jitl/quickjs-wasmfile-release-sync'
import wasm from '@jitl/quickjs-wasmfile-release-sync/wasm?url'
import { newQuickJSWASMModuleFromVariant, newVariant, type QuickJSContext } from 'quickjs-emscripten-core'
import domSource from 'linkedom/worker?raw'

const engine = newQuickJSWASMModuleFromVariant(newVariant(variant, { wasmLocation: wasm }))
let context: QuickJSContext | undefined
let logs: string[] = []
let deadline = 0
function evaluate(vm: QuickJSContext, source: string, module = false, filename = 'input.js') {
  const out = vm.evalCode(source, filename, { type: module ? 'module' : 'global' })
  if (out.error) {
    const err = vm.dump(out.error)
    out.error.dispose()
    throw new Error(err?.message || String(err))
  }
  return out.value
}
function exec(vm: QuickJSContext, source: string, module = false) {
  evaluate(vm, source, module).dispose()
}
function string(vm: QuickJSContext, source: string) {
  const value = evaluate(vm, source)
  try {
    return vm.getString(value)
  } finally {
    value.dispose()
  }
}
function drain(vm: QuickJSContext) {
  const jobs = vm.runtime.executePendingJobs(1000)
  if (jobs.error) {
    const err = vm.dump(jobs.error)
    jobs.error.dispose()
    throw new Error(err?.message || String(err))
  }
  if (vm.runtime.hasPendingJob()) throw new Error('Too many queued jobs.')
}

self.onmessage = async (
  event: MessageEvent<{
    op: 'run' | 'event'
    code?: string
    html?: string
    node?: number
    kind?: string
    value?: string
    checked?: boolean
  }>,
) => {
  try {
    const msg = event.data
    if (msg.op === 'run') {
      context?.dispose()
      const engineModule = await engine
      const vm = engineModule.newContext()
      context = vm
      logs = []
      vm.runtime.setMemoryLimit(48 * 1024 * 1024)
      vm.runtime.setMaxStackSize(1024 * 1024)
      deadline = Date.now() + 2300
      vm.runtime.setInterruptHandler(() => Date.now() > deadline)
      vm.runtime.setModuleLoader((name) => {
        if (name === 'local-dom') return domSource
        throw new Error('External modules are unavailable.')
      })
      // QuickJS intentionally has no browser globals. The DOM parser uses
      // atob for its static entity table; these bridges only transform strings.
      for (const [name, transform] of Object.entries({ atob, btoa })) {
        const codec = vm.newFunction(name, (input) => {
          const value = vm.getString(input)
          if (value.length > 2000000) throw new Error('Base64 input exceeds 2 million characters.')
          return vm.newString(transform(value))
        })
        vm.setProp(vm.global, name, codec)
        codec.dispose()
      }
      const numberFormat = vm.newFunction('__formatNumber', (number, argumentsHandle) => {
        const args = vm.getString(argumentsHandle)
        if (args.length > 4096) throw new Error('Number format arguments are too long.')
        const [locale, options] = JSON.parse(args)
        return vm.newString(new Intl.NumberFormat(locale, options).format(vm.getNumber(number)))
      })
      vm.setProp(vm.global, '__formatNumber', numberFormat)
      numberFormat.dispose()
      exec(
        vm,
        "globalThis.Intl={NumberFormat:class {constructor(locale,options){const args=JSON.stringify([locale||'en-US',options||{}]);this.format=n=>__formatNumber(Number(n),args)}}};globalThis.queueMicrotask=fn=>Promise.resolve().then(fn)",
      )
      const write = vm.newFunction('write', (message) => {
        if (logs.length < 250) logs.push(vm.getString(message).slice(0, 8000))
      })
      vm.setProp(vm.global, '__write', write)
      write.dispose()
      exec(
        vm,
        "globalThis.__show = x => {try{return typeof x==='string'?x:typeof x==='bigint'?String(x)+'n':JSON.stringify(x)??String(x)}catch{return String(x)}}; globalThis.console = Object.fromEntries(['log','info','warn','error','debug','dir','table'].map(k=>[k,(...args)=>__write(args.map(__show).join(' ').slice(0,8000))]));",
      )
      if (msg.html !== undefined) {
        exec(
          vm,
          "import {parseHTML, Event, CustomEvent} from 'local-dom'; const page=parseHTML(" +
            JSON.stringify(msg.html) +
            '); globalThis.document=page.document; globalThis.window=globalThis; globalThis.Event=Event; globalThis.CustomEvent=CustomEvent;',
          true,
        )
        const inline = JSON.parse(
          string(
            vm,
            "JSON.stringify(Array.from(document.querySelectorAll('script')).filter(s=>!s.getAttribute('src')&&['','text/javascript','application/javascript'].includes(s.getAttribute('type')||'')).map(s=>s.textContent))",
          ),
        ) as string[]
        for (const script of inline) exec(vm, script)
        exec(
          vm,
          "for(const n of document.querySelectorAll('*'))for(const k of ['click','input','change']){const s=n.getAttribute('on'+k);if(s)n.addEventListener(k,new Function('event',s))}",
        )
      }
      const result = evaluate(vm, msg.code || '')
      vm.setProp(vm.global, '__result', result)
      result.dispose()
      drain(vm)
      if (msg.html === undefined) {
        const final = string(vm, "typeof __result==='undefined'?'':__show(__result).slice(0,50000)")
        self.postMessage({ text: [...logs, ...(final ? [final] : [])].join('\n') || 'Completed.' })
        vm.dispose()
        context = undefined
        return
      }
    } else {
      if (!context) return
      deadline = Date.now() + 1000
      const vm = context
      exec(
        vm,
        '{const n=globalThis.__nodes[' +
          Number(msg.node) +
          '];if(n){' +
          (msg.value !== undefined ? 'n.value=' + JSON.stringify(msg.value) + ';' : '') +
          (msg.checked !== undefined ? 'n.checked=' + Boolean(msg.checked) + ';' : '') +
          'n.dispatchEvent(new Event(' +
          JSON.stringify(msg.kind) +
          ',{bubbles:true,cancelable:true}));}}',
      )
      drain(vm)
    }
    const vm = context!
    const html = string(
      vm,
      "globalThis.__nodes=Array.from(document.querySelectorAll('*')); __nodes.forEach((n,i)=>n.setAttribute('data-preview-node',String(i))); document.toString()",
    )
    if (html.length > 1500000) throw new Error('Preview exceeds 1.5 million characters.')
    self.postMessage({ html, logs })
  } catch (e) {
    self.postMessage({ error: (e as Error).message })
  }
}
