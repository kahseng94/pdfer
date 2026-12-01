import { useEffect, useRef, useState } from 'react'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'
import { saveFile } from '../../../lib/api'
import { generatePair, exportPair, type KeyAlgorithm, type KeyFormat } from './keys'

export function KeyPanel({ rsa = false, active }: { rsa?: boolean; active: boolean }) {
  const [algo, setAlgo] = useState<KeyAlgorithm>(rsa ? 'RSA' : 'Ed25519')
  const [bits, setBits] = useState(2048), [format, setFormat] = useState<KeyFormat>('PEM')
  const [pair, setPair] = useState<CryptoKeyPair | null>(null), [encoded, setEncoded] = useState<{ public: string; private: string } | null>(null)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [visible, setVisible] = useState(false)
  const serial = useRef(0)
  function reset() { serial.current++; setPair(null); setEncoded(null); setError(''); setVisible(false); setBusy(false) }
  useEffect(() => { if (!active) reset(); return () => { serial.current++ } }, [active])
  useEffect(() => {
    let live = true
    setEncoded(null); setVisible(false)
    if (pair) exportPair(pair, format).then(output => { if (live) setEncoded(output) }).catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [pair, format])
  async function generate() {
    reset()
    const id = serial.current
    setBusy(true)
    try { const key = await generatePair(algo, bits); if (serial.current === id) setPair(key) }
    catch (e) { if (serial.current === id) setError((e as Error).message) }
    finally { if (serial.current === id) setBusy(false) }
  }
  const css = FIELD + ' block px-3 py-2'
  function download(part: 'public' | 'private') {
    if (!encoded) return
    const stem = algo.toLowerCase().replace(/[^a-z0-9]+/g, '-') + (algo === 'RSA' ? '-' + bits : '')
    const ext = format === 'JWK' ? '.jwk' : format === 'PEM' ? '.pem' : part === 'public' ? '.pub' : '.key'
    saveFile(new File([encoded[part]], stem + '-' + part + ext, { type: format === 'JWK' ? 'application/jwk+json' : 'text/plain' }))
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      {!rsa && <label>Algorithm<select className={css} value={algo} onChange={e => { reset(); setAlgo(e.target.value as KeyAlgorithm) }}>{['Ed25519', 'RSA', 'ECDSA P-256', 'ECDSA P-384'].map(a => <option key={a}>{a}</option>)}</select></label>}
      {algo === 'RSA' && <label>RSA key size<select className={css} value={bits} onChange={e => { reset(); setBits(Number(e.target.value)) }}>{[2048, 3072, 4096].map(n => <option key={n}>{n}</option>)}</select></label>}
      {!rsa && <label>Export format<select className={css} value={format} onChange={e => setFormat(e.target.value as KeyFormat)}>{['PEM', 'JWK', 'OpenSSH'].map(f => <option key={f}>{f}</option>)}</select></label>}
      <Button disabled={busy} className="w-auto" onClick={() => void generate()}>{busy ? 'Generating…' : 'Generate key pair'}</Button>
    </div>
    {error && <ErrorMessage>{error}</ErrorMessage>}
    {encoded && <div className="space-y-3">
      <label className="block">Public key<textarea className={css + ' min-h-32 w-full font-mono text-xs'} value={encoded.public} readOnly /></label>
      <div className="flex flex-wrap items-center gap-3"><Button className="w-auto" onClick={() => download('public')}>Download public key</Button><Button className="w-auto" onClick={() => download('private')}>Download private key</Button>
        <button aria-pressed={visible} onClick={() => setVisible(v => !v)}>{visible ? 'Hide private key' : 'Show private key'}</button></div>
      {visible && <label className="block">Private key<textarea className={css + ' min-h-32 w-full font-mono text-xs'} value={encoded.private} readOnly /></label>}
    </div>}
  </div>
}
