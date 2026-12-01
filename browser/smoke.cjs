/** Exercise the built static site with Chromium. Set PDFER_PLAYWRIGHT_MODULE to an installed Playwright package. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { chromium } = require(process.env.PDFER_PLAYWRIGHT_MODULE || 'playwright')

function fixture() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 200] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((obj, i) => { offsets.push(pdf.length); pdf += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n' })
  const start = pdf.length
  return pdf + 'xref\n0 5\n0000000000 65535 f \n' + offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n'
}
function wordDocument() {
  const { createRequire } = require('node:module')
  const { zipSync, strToU8 } = createRequire(path.join(__dirname, '../frontend/package.json'))('fflate')
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Browser release test</w:t></w:r></w:p><w:sectPr/></w:body></w:document>'),
  })).toString('base64')
}
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.ttf': 'font/ttf' }
async function main() {
  const directory = path.resolve(process.argv[2] || path.join(__dirname, '../frontend/dist-browser'))
  let networkApi = 0, bytes = 0
  const diskParts = new Set()
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    if (name.startsWith('/api/')) { networkApi++; res.writeHead(404).end(); return }
    const file = path.resolve(directory, '.' + (name === '/' ? '/index.html' : name))
    if (!file.startsWith(directory + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return }
    bytes += fs.statSync(file).size
    if (name.includes('/engine/disk/')) diskParts.add(name)
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless', 'X-Content-Type-Options': 'nosniff' })
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PDFER_CHROMIUM ? { executablePath: process.env.PDFER_CHROMIUM } : {}) })
    const page = await browser.newPage()
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.waitForFunction(() => navigator.serviceWorker.controller && document.querySelector('button'))
    const totals = await page.evaluate(async () => {
      const counts = await Promise.all(['catalog', 'developer'].map(async lib => (await (await fetch('/api/' + lib + '/tools')).json()).length))
      return { catalog: counts[0], developer: counts[1] }
    })
    assert.ok(totals.catalog > 0 && totals.developer > 0)
    assert.equal(diskParts.size, 0)
    console.log('Catalog and Developer entries', totals)
    const start = performance.now()
    const result = await page.evaluate(async raw => {
      const form = new FormData()
      form.append('file', new File([raw], 'two-pages.pdf', { type: 'application/pdf' }))
      form.append('mode', 'extract'); form.append('ranges', '2')
      const output = await fetch('/api/split', { method: 'POST', body: form })
      if (!output.ok) throw new Error(await output.text())
      const contents = new Uint8Array(await output.arrayBuffer())
      return { marker: new TextDecoder().decode(contents.subarray(0, 5)), bytes: contents.byteLength, download: output.headers.get('content-disposition') }
    }, fixture())
    assert.equal(result.marker, '%PDF-'); assert.match(result.download || '', /attachment/)
    console.log('PDF extraction', result, { coldSeconds: Math.round((performance.now() - start) / 1000), totalNetworkMiB: Math.round(bytes / 1048576), diskParts: diskParts.size })
    const image = await page.evaluate(async () => {
      const canvas = document.createElement('canvas'); canvas.width = 24; canvas.height = 12
      canvas.getContext('2d').fillRect(0, 0, 24, 12)
      const png = await new Promise(done => canvas.toBlob(done, 'image/png'))
      const data = new FormData(); data.set('files', new File([png], 'sample.png', { type: 'image/png' }))
      const r = await fetch('/api/images', { method: 'POST', body: data })
      if (!r.ok) throw new Error(await r.text())
      return new TextDecoder().decode((await r.arrayBuffer()).slice(0, 5))
    })
    assert.equal(image, '%PDF-')
    const matrix = await page.evaluate(async () => {
      const data = new FormData()
      data.set('values', JSON.stringify({ colors: '#ff0000\n#00ff00', vision: 'Achromatopsia' }))
      const r = await fetch('/api/catalog/color-blindness-simulator', { method: 'POST', body: data })
      if (!r.ok) throw new Error(await r.text())
      return (await r.json()).rows
    })
    assert.deepEqual(matrix, [['#ff0000', '#7f7f7f'], ['#00ff00', '#dcdcdc']])
    console.log('PNG conversion and NumPy color matrix verified.')
    const office = await page.evaluate(async () => (await fetch('/api/office/status')).json())
    assert.equal(office.available, true, office.message)
    const officePdf = await page.evaluate(async raw => {
      const data = new FormData()
      data.set('kind', 'word')
      data.set('file', new File([Uint8Array.from(atob(raw), c => c.charCodeAt(0))], 'sample.docx',
        { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }))
      const r = await fetch('/api/office', { method: 'POST', body: data })
      if (!r.ok) throw new Error(await r.text())
      return new TextDecoder().decode((await r.arrayBuffer()).slice(0, 5))
    }, wordDocument())
    assert.equal(officePdf, '%PDF-')
    assert.equal(networkApi, 0)
    console.log('Office, image conversion, NumPy color simulation and zero network API requests verified.')
  } finally { if (browser) await browser.close(); server.close() }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
