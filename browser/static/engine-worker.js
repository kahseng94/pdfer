/* The OS and all inputs live in this worker. The emulated machine has no network adapter. */
const HEADER = 65536
const CAPACITY = 1024 * 1024 * 1024
const url = name => new URL(name, self.location.href).href
const decoder = new TextDecoder(), encoder = new TextEncoder()
let instance, input, output, serial, ready = false, running = 0, lastLog = ''

function checkedIndex(offset, size, limit) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 || offset + size > limit) throw new Error('Browser disk access exceeds available space.')
}
class MemoryDisk {
  size = CAPACITY
  pages = new Map()
  clear() { this.pages.clear() }
  read(dest, begin, length, at) { return this.copy(dest, begin, length, at, false) }
  write(src, begin, length, at) { return this.copy(src, begin, length, at, true) }
  copy(bytes, begin, length, at, write) {
    checkedIndex(at, length, this.size)
    for (let done = 0; done < length;) {
      const p = at + done, page = Math.floor(p / HEADER), index = p % HEADER
      const n = Math.min(HEADER - index, length - done)
      let block = this.pages.get(page)
      if (write) {
        if (!block) { block = new Uint8Array(HEADER); this.pages.set(page, block) }
        block.set(bytes.subarray(begin + done, begin + done + n), index)
      } else if (block) bytes.set(block.subarray(index, index + n), begin + done)
      else bytes.fill(0, begin + done, begin + done + n)
      done += n
    }
    return length
  }
}
class SystemDisk {
  constructor(manifest) { this.size = manifest.size; this.chunkSize = manifest.chunkSize; this.parts = manifest.parts; this.cache = new Map(); this.loaded = new Set(); this.bytes = 0 }
  read(dest, begin, length, at) {
    length = Math.min(length, this.size - at)
    checkedIndex(at, length, this.size)
    for (let done = 0; done < length;) {
      const p = at + done, index = Math.floor(p / this.chunkSize)
      let chunk = this.cache.get(index)
      if (!chunk) {
        // QEMU issues synchronous pread calls. This worker may synchronously read immutable static assets.
        const request = new XMLHttpRequest()
        request.open('GET', url('disk/' + (this.parts?.[index] ?? index) + '.bin'), false)
        request.responseType = 'arraybuffer'
        request.send()
        if (request.status !== 200) throw new Error('Could not load engine disk part ' + index + ' (HTTP ' + request.status + ').')
        chunk = new Uint8Array(request.response)
        if (chunk.length !== Math.min(this.chunkSize, this.size - index * this.chunkSize)) throw new Error('Incomplete browser engine disk part ' + index + '.')
        if (!this.loaded.has(index)) {
          this.loaded.add(index); this.bytes += chunk.length
          if (this.loaded.size === 1 || this.loaded.size % 4 === 0) self.postMessage({ kind: 'progress', bytes: this.bytes })
        }
        this.cache.set(index, chunk)
        if (this.cache.size > 32) this.cache.delete(this.cache.keys().next().value)
      } else { this.cache.delete(index); this.cache.set(index, chunk) }
      const from = p % this.chunkSize, n = Math.min(length - done, chunk.length - from)
      dest.set(chunk.subarray(from, from + n), begin + done); done += n
    }
    return length
  }
}
function mountDisk(fs, name, disk) {
  fs.createDataFile('/', name, new Uint8Array(), true, !!disk.write, true)
  const node = fs.lookupPath('/' + name).node
  node.usedBytes = disk.size
  node.stream_ops = { ...node.stream_ops,
    read: (_stream, bytes, begin, length, at) => disk.read(bytes, begin, length, at),
    write: (_stream, bytes, begin, length, at) => disk.write(bytes, begin, length, at),
  }
}
function port(onLine) {
  let input = [], pending = '', settings = { iflag: 0, oflag: 0, cflag: 191, lflag: 0, cc: Array(32).fill(0) }
  const waiters = new Set()
  return {
    get readable() { return input.length > 0 }, get writable() { return true },
    read(n) { return input.splice(0, n) },
    push(line) { input.push(...encoder.encode(line + '\n')); for (const f of waiters) f() },
    write(bytes) {
      pending += decoder.decode(Uint8Array.from(bytes), { stream: true })
      let index
      while ((index = pending.indexOf('\n')) >= 0) { onLine(pending.slice(0, index).replace(/\r/g, '')); pending = pending.slice(index + 1) }
    },
    ioctl(op, value) { if (op === 'TCGETS') return settings; if (op === 'TCSETS') settings = value; if (op === 'TIOCGWINSZ') return [80, 24] },
    onReadable(f) { waiters.add(f); return { dispose: () => waiters.delete(f) } },
    onSignal() { return { dispose() {} } },
  }
}
function signalFailure(reason) {
  self.postMessage({ kind: 'failure', message: String(reason?.message || reason), lastLog })
}
function serialLine(line) {
  if (line === 'PDFER1 READY') { ready = true; self.postMessage({ kind: 'ready' }); return }
  if (line.startsWith('PDFER1 DONE ')) {
    try {
      const descriptor = new Uint8Array(HEADER)
      output.read(descriptor, 0, HEADER, 0)
      const len = new DataView(descriptor.buffer).getUint32(0)
      checkedIndex(4, len, HEADER)
      const info = JSON.parse(decoder.decode(descriptor.subarray(4, 4 + len)))
      if (info.id !== running || info.id !== Number(line.slice(12))) throw new Error('Unexpected browser guest response.')
      checkedIndex(HEADER, info.size, output.size)
      const body = new Uint8Array(info.size)
      output.read(body, 0, body.length, HEADER)
      input.clear(); output.clear(); running = 0
      self.postMessage({ kind: 'result', id: info.id, status: info.status, headers: info.headers, body: body.buffer }, [body.buffer])
    } catch (e) { signalFailure(e) }
    return
  }
  if (line.startsWith('PDFER1 ERROR ')) {
    self.postMessage({ kind: 'requestError', id: running, message: line.slice(13) }); running = 0; input.clear(); output.clear(); return
  }
  if (/Kernel panic - not syncing/.test(line)) { signalFailure(line); return }
  if (line.startsWith('pdfer: ')) self.postMessage({ kind: 'progress', stage: line.slice(7) })
  if (line.trim()) {
    lastLog = (lastLog + '\n' + line).slice(-2400)
    if (/panic|Traceback|not found|error|fail|switch_root/i.test(line)) self.postMessage({ kind: 'log', message: line })
  }
}
async function asset(name) {
  const r = await fetch(url(name))
  if (!r.ok) throw new Error('Could not load engine asset ' + name + '.')
  return new Uint8Array(await r.arrayBuffer())
}
async function boot() {
  if (!self.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') throw new Error('This static host must serve COOP and COEP headers to run the local document engine.')
  const [factory, rom, kernel, initrd, manifest] = await Promise.all([
    import('./out.js'), asset('load-rom.data'), asset('load-kernel.data'), asset('load-initramfs.data'), fetch(url('disk.json')).then(r => r.json()),
  ])
  input = new MemoryDisk(); output = new MemoryDisk()
  serial = port(serialLine)
  const args = ['-nographic', '-M', 'pc', '-cpu', 'qemu64,+ssse3,+sse4.1,+sse4.2', '-m', '1024M', '-accel', 'tcg,tb-size=128', '-L', '/rom', '-nic', 'none', '-no-reboot', '-object', 'rng-random,filename=/dev/urandom,id=rng0', '-device', 'virtio-rng-pci,rng=rng0',
    '-kernel', '/vmlinuz', '-initrd', '/initramfs', '-append', 'console=ttyS0 root=/dev/vda rootfstype=ext4 noautodetect hostname=pdfer random.trust_cpu=on loglevel=5']
  for (const [i, name] of ['system', 'input', 'output'].entries()) {
    args.push('-drive', 'id=d' + i + ',file=/' + name + ',format=' + (i === 0 ? 'qcow2' : 'raw') + ',if=none,cache=writeback' + (i < 2 ? ',readonly=on' : ''), '-device', 'virtio-blk-pci,drive=d' + i)
  }
  instance = await factory.default({ arguments: args, pty: serial, mainScriptUrlOrBlob: url('out.js'), locateFile: url,
    print: serialLine, printErr: serialLine, onAbort: signalFailure,
    preRun: [mod => {
      const fs = mod.FS
      fs.mkdir('/rom')
      const roms = [['bios-256k.bin', 262144], ['efi-virtio.rom', 422912], ['kvmvapic.bin', 432128], ['linuxboot_dma.bin', 433664], ['vgabios-stdvga.bin', 473088]]
      let start = 0
      for (const [name, end] of roms) { fs.createDataFile('/rom', name, rom.subarray(start, end), true, false, true); start = end }
      fs.createDataFile('/', 'vmlinuz', kernel, true, false, true)
      fs.createDataFile('/', 'initramfs', initrd, true, false, true)
      mountDisk(fs, 'system', new SystemDisk(manifest)); mountDisk(fs, 'input', input); mountDisk(fs, 'output', output)
      const poll = mod.TTY.stream_ops.poll
      mod.TTY.stream_ops.poll = (stream, timeout) => serial.readable ? poll(stream, timeout) : 4
    }],
  })
}
self.onmessage = e => {
  if (e.data.kind === 'boot') { boot().catch(signalFailure); return }
  const { id, method, path, headers, body } = e.data
  try {
    if (!ready || !instance || running) throw new Error('The browser guest is busy.')
    const bytes = new Uint8Array(body)
    checkedIndex(HEADER, bytes.length, CAPACITY)
    const meta = encoder.encode(JSON.stringify({ id, method, path, headers, size: bytes.length }))
    checkedIndex(4, meta.length, HEADER)
    const h = new Uint8Array(4 + meta.length)
    new DataView(h.buffer).setUint32(0, meta.length); h.set(meta, 4)
    input.clear(); output.clear(); input.write(h, 0, h.length, 0); input.write(bytes, 0, bytes.length, HEADER)
    running = id; serial.push('PDFER1 RUN ' + id)
  } catch (err) { self.postMessage({ kind: 'requestError', id, message: err.message }) }
}
