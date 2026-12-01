import { base64 } from '../jellykit-security/envelope'

export type KeyAlgorithm = 'RSA' | 'Ed25519' | 'ECDSA P-256' | 'ECDSA P-384'
export type KeyFormat = 'PEM' | 'JWK' | 'OpenSSH'

const encoder = new TextEncoder()
export function unbase64url(s: string) {
  if (!/^[a-z0-9_-]*$/i.test(s) || s.length % 4 === 1) throw new Error('Invalid Base64url encoding.')
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
}
function concat(...parts: Uint8Array[]) {
  const joined = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const p of parts) { joined.set(p, offset); offset += p.length }
  return joined
}
function u32(n: number) {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, n)
  return bytes
}
function wire(value: Uint8Array | string) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value
  return concat(u32(bytes.length), bytes)
}
/** SSH mpint is a signed, minimal big-endian integer. JWK integers are unsigned. */
function mpint(value: string) {
  const raw = unbase64url(value)
  let index = 0
  while (index < raw.length && raw[index] === 0) index++
  const unsigned = raw.subarray(index)
  return wire(unsigned[0] & 0x80 ? concat(Uint8Array.of(0), unsigned) : unsigned)
}
function pem(label: string, bytes: Uint8Array) {
  return '-----BEGIN ' + label + '-----\n' + base64(bytes).match(/.{1,64}/g)!.join('\n') + '\n-----END ' + label + '-----\n'
}
function openSSH(jwk: JsonWebKey) {
  let name: string, publicPart: Uint8Array, privatePart: Uint8Array
  if (jwk.kty === 'RSA') {
    name = 'ssh-rsa'
    publicPart = concat(wire(name), mpint(jwk.e!), mpint(jwk.n!))
    privatePart = concat(wire(name), ...[jwk.n!, jwk.e!, jwk.d!, jwk.qi!, jwk.p!, jwk.q!].map(mpint))
  } else if (jwk.kty === 'OKP' && jwk.crv === 'Ed25519') {
    name = 'ssh-ed25519'
    const point = unbase64url(jwk.x!)
    publicPart = concat(wire(name), wire(point))
    privatePart = concat(publicPart, wire(concat(unbase64url(jwk.d!), point)))
  } else if (jwk.kty === 'EC' && (jwk.crv === 'P-256' || jwk.crv === 'P-384')) {
    const curve = jwk.crv === 'P-256' ? 'nistp256' : 'nistp384'
    name = 'ecdsa-sha2-' + curve
    const point = concat(Uint8Array.of(4), unbase64url(jwk.x!), unbase64url(jwk.y!))
    publicPart = concat(wire(name), wire(curve), wire(point))
    privatePart = concat(publicPart, mpint(jwk.d!))
  } else throw new Error('Unsupported OpenSSH key type.')
  const check = crypto.getRandomValues(new Uint8Array(4))
  const privateBlock = concat(check, check, privatePart, wire(''))
  const padding = Uint8Array.from({ length: (8 - privateBlock.length % 8) % 8 }, (_, i) => i + 1)
  const container = concat(encoder.encode('openssh-key-v1\0'), wire('none'), wire('none'), wire(''), u32(1), wire(publicPart), wire(concat(privateBlock, padding)))
  return { public: name + ' ' + base64(publicPart) + '\n', private: pem('OPENSSH PRIVATE KEY', container) }
}
export async function generatePair(algorithm: KeyAlgorithm, bits: number): Promise<CryptoKeyPair> {
  if (algorithm === 'RSA') {
    if (![2048, 3072, 4096].includes(bits)) throw new Error('Choose a supported RSA key size.')
    return crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: bits, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' }, true, ['sign', 'verify'])
  }
  if (algorithm === 'Ed25519') return crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as Promise<CryptoKeyPair>
  return crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: algorithm === 'ECDSA P-256' ? 'P-256' : 'P-384' }, true, ['sign', 'verify'])
}
export async function exportPair(pair: CryptoKeyPair, format: KeyFormat) {
  if (format === 'PEM') {
    const [pub, priv] = await Promise.all([crypto.subtle.exportKey('spki', pair.publicKey), crypto.subtle.exportKey('pkcs8', pair.privateKey)])
    return { public: pem('PUBLIC KEY', new Uint8Array(pub)), private: pem('PRIVATE KEY', new Uint8Array(priv)) }
  }
  const priv = await crypto.subtle.exportKey('jwk', pair.privateKey)
  if (format === 'OpenSSH') return openSSH(priv)
  const pub = await crypto.subtle.exportKey('jwk', pair.publicKey)
  return { public: JSON.stringify(pub, null, 2) + '\n', private: JSON.stringify(priv, null, 2) + '\n' }
}
