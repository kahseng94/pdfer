/** EVRY v1 uses big-endian lengths. The 37-byte header is AES-GCM associated data. */
const HEADER_BYTES = 37
const DEFAULT_ROUNDS = 600_000
const MAX_PLAINTEXT = 128 * 1024 * 1024
const encoder = new TextEncoder()
const magic = [0x45, 0x56, 0x52, 0x59]
export const maxEncryptedBytes = MAX_PLAINTEXT + HEADER_BYTES + 2 + 65535 + 16

async function key(password: string, salt: Uint8Array<ArrayBuffer>, rounds: number) {
  if (!password) throw new Error('Enter a password.')
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password.normalize('NFC')),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function seal(
  contents: Uint8Array<ArrayBuffer>,
  password: string,
  name = '',
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (contents.length > MAX_PLAINTEXT) throw new Error('Choose a file of 128 MiB or smaller.')
  const filename = encoder.encode(name)
  if (filename.length > 65535) throw new Error('The filename is too long.')
  signal?.throwIfAborted()
  const header = new Uint8Array(HEADER_BYTES)
  header.set(magic)
  header[4] = 1
  new DataView(header.buffer).setUint32(5, DEFAULT_ROUNDS)
  crypto.getRandomValues(header.subarray(9, 25))
  crypto.getRandomValues(header.subarray(25, 37))
  const derived = await key(password, header.slice(9, 25), DEFAULT_ROUNDS)
  signal?.throwIfAborted()
  const message = new Uint8Array(2 + filename.length + contents.length)
  new DataView(message.buffer).setUint16(0, filename.length)
  message.set(filename, 2)
  message.set(contents, 2 + filename.length)
  try {
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: header.subarray(25), additionalData: header },
      derived,
      message,
    )
    signal?.throwIfAborted()
    const out = new Uint8Array(HEADER_BYTES + encrypted.byteLength)
    out.set(header)
    out.set(new Uint8Array(encrypted), HEADER_BYTES)
    return out
  } finally {
    message.fill(0)
  }
}

export async function unseal(envelope: Uint8Array<ArrayBuffer>, password: string, signal?: AbortSignal) {
  if (envelope.length > maxEncryptedBytes) throw new Error('The encrypted file exceeds the supported size.')
  if (
    envelope.length < HEADER_BYTES + 2 + 16 ||
    !magic.every((byte, i) => envelope[i] === byte) ||
    envelope[4] !== 1
  )
    throw new Error('Choose a supported EVRY v1 encrypted file or message.')
  const header = envelope.slice(0, HEADER_BYTES)
  const rounds = new DataView(header.buffer).getUint32(5)
  if (rounds < 1000 || rounds > 10_000_000) throw new Error('The encrypted header is invalid.')
  signal?.throwIfAborted()
  const derived = await key(password, header.slice(9, 25), rounds)
  signal?.throwIfAborted()
  let message: Uint8Array<ArrayBuffer>
  try {
    message = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: header.subarray(25), additionalData: header },
        derived,
        envelope.subarray(HEADER_BYTES),
      ),
    )
  } catch {
    throw new Error('Authentication failed. Check the password and the integrity of the encrypted data.')
  }
  try {
    signal?.throwIfAborted()
    if (message.length < 2) throw new Error('The authenticated payload is incomplete.')
    const length = new DataView(message.buffer).getUint16(0)
    if (length > message.length - 2) throw new Error('The authenticated filename length is invalid.')
    return {
      name: new TextDecoder('utf-8', { fatal: true }).decode(message.subarray(2, 2 + length)),
      data: message.slice(2 + length),
    }
  } finally {
    message.fill(0)
  }
}

export function base64(bytes: Uint8Array) {
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 32768)
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 32768)))
  return btoa(chunks.join(''))
}

export function fromBase64(text: string) {
  const normalized = text.replace(/\s/g, '')
  if (!normalized || normalized.length > (maxEncryptedBytes * 4) / 3 + 4)
    throw new Error('Enter a supported Base64 ciphertext.')
  try {
    return Uint8Array.from(atob(normalized), (c) => c.charCodeAt(0))
  } catch {
    throw new Error('The ciphertext is not valid Base64.')
  }
}

export function safeFilename(value: string, backup: string) {
  function clean(raw: string) {
    const leaf = raw.replaceAll('\\', '/').split('/').at(-1) ?? ''
    const safe = Array.from(leaf, (c) => {
      const point = c.codePointAt(0)!
      return point < 32 || point === 127 || '<>:"|?*'.includes(c) ? '_' : c
    })
      .join('')
      .trim()
      .replace(/^\.+|\.+$/g, '')
    return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safe) ? '_' + safe : safe
  }
  return clean(value) || clean(backup) || 'decrypted'
}
