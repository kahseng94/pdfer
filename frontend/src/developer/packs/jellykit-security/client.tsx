import type { Runner } from '../../types'
import { base64, fromBase64, maxEncryptedBytes, safeFilename, seal, unseal } from './envelope'

function encryptionPassword(values: Record<string, string>) {
  if (!values.password) throw new Error('Enter a password.')
  if (values.confirmation !== values.password) throw new Error('The passwords do not match.')
  return values.password
}
export const runners: Record<string, Runner> = {
  'encrypt-text': async (v, _files, signal) => ({
    text: base64(await seal(new TextEncoder().encode(v.input), encryptionPassword(v), '', signal)),
  }),
  'decrypt-text': async (v, _files, signal) => {
    const message = await unseal(fromBase64(v.input), v.password, signal)
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(message.data) }
    } catch {
      throw new Error('The decrypted contents are binary. Use Decrypt File to save them.')
    }
  },
  'encrypt-file': async (v, files, signal) => {
    const pass = encryptionPassword(v),
      file = files[0]
    if (!file) throw new Error('Choose a file to encrypt.')
    if (file.size > 128 * 1024 * 1024) throw new Error('Choose a file of 128 MiB or smaller.')
    const encrypted = await seal(new Uint8Array(await file.arrayBuffer()), pass, file.name, signal)
    return { file: new File([encrypted], file.name + '.enc', { type: 'application/octet-stream' }) }
  },
  'decrypt-file': async (v, files, signal) => {
    const file = files[0]
    if (!file) throw new Error('Choose an encrypted file.')
    if (file.size > maxEncryptedBytes) throw new Error('The encrypted file exceeds the supported size.')
    const message = await unseal(new Uint8Array(await file.arrayBuffer()), v.password, signal)
    return {
      file: new File([message.data], safeFilename(message.name, file.name.replace(/\.enc$/i, '')), {
        type: 'application/octet-stream',
      }),
    }
  },
}
