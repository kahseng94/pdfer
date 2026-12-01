const CHUNK = 1024 * 1024
export const hexByte = (n: number) => n.toString(16).padStart(2, '0')
export const hexOffset = (n: number) => '0x' + n.toString(16).toUpperCase().padStart(8, '0')
export const hexString = (bytes: Uint8Array) => Array.from(bytes, hexByte).join(' ')
export const readBytes = async (file: Blob, from: number, to: number) =>
  new Uint8Array(await file.slice(from, to).arrayBuffer())

export function readOffset(input: string, size: number) {
  const text = input.trim()
  if (!/^(?:0x[0-9a-f]+|\d+)$/i.test(text)) throw new Error('Enter a decimal offset or a hex offset beginning with 0x.')
  const offset = Number(text)
  if (!Number.isSafeInteger(offset) || offset >= size) throw new Error('The offset falls outside the file.')
  return offset
}
export function needleBytes(input: string, mode: string) {
  if (!input) throw new Error('Enter a search term.')
  if (mode === 'Text') return new TextEncoder().encode(input)
  const digits = input.replace(/\s/g, '')
  if (!/^(?:[0-9a-f]{2})+$/i.test(digits)) throw new Error('Enter complete hexadecimal byte pairs.')
  return Uint8Array.from(digits.match(/../g)!, s => parseInt(s, 16))
}

/** KMP carries its matched prefix across chunks, including a match larger than a chunk. */
export async function findBytes(file: Blob, needle: Uint8Array, start: number, end: number, signal: AbortSignal) {
  if (!needle.length) throw new Error('Enter a search term.')
  const prefix = new Uint32Array(needle.length)
  for (let i = 1, match = 0; i < needle.length; i++) {
    while (match && needle[i] !== needle[match]) match = prefix[match - 1]
    if (needle[i] === needle[match]) match++
    prefix[i] = match
  }
  let match = 0
  for (let at = start; at < end; at += CHUNK) {
    signal.throwIfAborted()
    const part = await readBytes(file, at, Math.min(end, at + CHUNK))
    for (let i = 0; i < part.length; i++) {
      while (match && part[i] !== needle[match]) match = prefix[match - 1]
      if (part[i] === needle[match]) match++
      if (match === needle.length) return at + i - match + 1
    }
  }
  return -1
}

export async function compareBytes(a: Blob, b: Blob, signal: AbortSignal) {
  let first: number | null = null
  let count = Math.abs(a.size - b.size)
  const shared = Math.min(a.size, b.size)
  for (let at = 0; at < shared; at += CHUNK) {
    signal.throwIfAborted()
    const end = Math.min(shared, at + CHUNK)
    const [left, right] = await Promise.all([readBytes(a, at, end), readBytes(b, at, end)])
    for (let i = 0; i < left.length; i++) {
      if (left[i] === right[i]) continue
      first ??= at + i
      count++
    }
  }
  if (first === null && count) first = shared
  return { count, first }
}

const signatures = [
  ['89504e470d0a1a0a', 'PNG image', 'image/png'], ['ffd8ff', 'JPEG image', 'image/jpeg'],
  ['474946383761', 'GIF image', 'image/gif'], ['474946383961', 'GIF image', 'image/gif'],
  ['49492a00', 'TIFF image', 'image/tiff'], ['4d4d002a', 'TIFF image', 'image/tiff'],
  ['424d', 'Bitmap image', 'image/bmp'], ['00000100', 'Icon', 'image/x-icon'],
  ['255044462d', 'PDF document', 'application/pdf'], ['53514c69746520666f726d6174203300', 'SQLite database', 'application/vnd.sqlite3'],
  ['504b0304', 'ZIP container', 'application/zip'], ['504b0506', 'ZIP container', 'application/zip'],
  ['504b0708', 'ZIP container', 'application/zip'], ['1f8b08', 'Gzip archive', 'application/gzip'],
  ['377abcaf271c', '7-Zip archive', 'application/x-7z-compressed'], ['526172211a07', 'RAR archive', 'application/vnd.rar'],
  ['425a68', 'Bzip2 archive', 'application/x-bzip2'], ['fd377a585a00', 'XZ archive', 'application/x-xz'],
  ['664c6143', 'FLAC audio', 'audio/flac'], ['494433', 'MP3 audio', 'audio/mpeg'],
  ['4f676753', 'Ogg container', 'application/ogg'], ['1a45dfa3', 'Matroska container', 'video/x-matroska'],
  ['774f4646', 'WOFF font', 'font/woff'], ['774f4632', 'WOFF2 font', 'font/woff2'],
  ['4f54544f', 'OpenType font', 'font/otf'], ['00010000', 'TrueType font', 'font/ttf'],
  ['0061736d', 'WebAssembly module', 'application/wasm'], ['7f454c46', 'ELF executable', 'application/x-elf'],
  ['4d5a', 'DOS/Windows executable', 'application/x-msdownload'], ['d0cf11e0a1b11ae1', 'OLE compound document', 'application/x-ole-storage'],
]
export function fileType(bytes: Uint8Array, whole = true) {
  if (!bytes.length) return ['Empty file', 'application/octet-stream', 'No bytes']
  const hex = Array.from(bytes.slice(0, 32), hexByte).join('')
  const ascii = new TextDecoder('latin1').decode(bytes)
  const riff = { WEBP: ['WebP image', 'image/webp'], WAVE: ['WAV audio', 'audio/wav'], 'AVI ': ['AVI video', 'video/x-msvideo'] }
  const kind = ascii.slice(8, 12) as keyof typeof riff
  if (ascii.startsWith('RIFF') && Object.hasOwn(riff, kind)) return [...riff[kind], 'RIFF ' + kind]
  if (ascii.slice(4, 8) === 'ftyp') {
    const brand = ascii.slice(8, 12)
    if (/^(avif|avis)$/.test(brand)) return ['AVIF image', 'image/avif', 'ftyp ' + brand]
    if (/^(heic|heix|hevc|mif1|msf1)$/.test(brand)) return ['HEIF image', 'image/heif', 'ftyp ' + brand]
    return [brand === 'qt  ' ? 'QuickTime movie' : 'MPEG-4 container', brand === 'qt  ' ? 'video/quicktime' : 'video/mp4', 'ftyp ' + brand]
  }
  if (ascii.slice(257, 262) === 'ustar') return ['Tar archive', 'application/x-tar', 'ustar at byte 257']
  const found = signatures.find(([magic]) => hex.startsWith(magic))
  if (found) return [found[1], found[2], found[0].match(/../g)!.join(' ')]
  if (/^(fffe|feff)/.test(hex)) return ['UTF-16 text', 'text/plain', 'Unicode byte-order mark']
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: !whole }).trimStart()
    if (/^(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) return ['SVG image', 'image/svg+xml', 'SVG markup']
    if (/^(?:<!doctype\s+html|<html[\s>])/i.test(text)) return ['HTML document', 'text/html', 'HTML markup']
    if (text.startsWith('<?xml')) return ['XML document', 'application/xml', 'XML declaration']
    if (!Array.from(text).some(c => c < ' ' && !'\t\r\n\f'.includes(c))) return ['UTF-8 text', 'text/plain', 'Readable UTF-8']
  } catch { /* A binary prefix need not decode to text. */ }
  return ['Unknown binary', 'application/octet-stream', 'Unrecognized signature']
}
