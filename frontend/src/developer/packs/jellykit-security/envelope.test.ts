import { expect, it } from 'vitest'
import { base64, fromBase64, safeFilename, seal, unseal } from './envelope'
import { runners } from './client'

const password = 'sample-interop-café'
const plain = 'pdfer compatibility · 你好\nsecond line'
// Generated through JellyKit's public Encrypt Text UI using only synthetic input.
const jellykit =
  'RVZSWQEACSfApnhSX71YtucNBPAkTLAl91Xq+V0xTHPJPw4Gwc1HfBYMEHXw/k50GjuDe7QF91ISdxEev6GzQWf2YytRGN/Zn7GNDLEDb9XnX9Ka/HFdxJdqyH85EEGz'

it('reads JellyKit EVRY v1 ciphertext and normalizes equivalent password forms', async () => {
  const value = await unseal(fromBase64(jellykit), password.normalize('NFD'))
  expect(new TextDecoder().decode(value.data)).toBe(plain)
  expect(value.name).toBe('')
})

it('round trips binary bytes, an empty file and its Unicode filename', async () => {
  const original = new File([new Uint8Array([0, 18, 255, 1, 122])], '測試-01.bin')
  const signal = new AbortController().signal
  const encrypted = (await runners['encrypt-file']({ password, confirmation: password }, [original], signal))
    .file!
  expect(encrypted.name).toBe(original.name + '.enc')
  const decoded = (await runners['decrypt-file']({ password }, [encrypted], signal)).file!
  expect(decoded.name).toBe(original.name)
  expect(new Uint8Array(await decoded.arrayBuffer())).toEqual(new Uint8Array(await original.arrayBuffer()))
  const empty = await unseal(await seal(new Uint8Array(0), password, 'empty'), password)
  expect(empty.data.length).toBe(0)
  expect(empty.name).toBe('empty')
})

it('uses independent salts and nonces and rejects tampered data and incorrect passwords', async () => {
  const a = await seal(new TextEncoder().encode('one'), password)
  const b = await seal(new TextEncoder().encode('one'), password)
  expect(a.slice(9, 25)).not.toEqual(b.slice(9, 25))
  expect(a.slice(25, 37)).not.toEqual(b.slice(25, 37))
  expect(new DataView(a.buffer).getUint32(5)).toBe(600000)
  const modified = a.slice()
  modified[modified.length - 1] ^= 8
  await expect(unseal(modified, password)).rejects.toThrow('Authentication')
  await expect(unseal(a, password + 'x')).rejects.toThrow('Authentication')
  const invalid = a.slice()
  new DataView(invalid.buffer).setUint32(5, 0xffffffff)
  await expect(unseal(invalid, password)).rejects.toThrow('header')
  expect(fromBase64(base64(a))).toEqual(a)
})

it('rejects malformed input, mismatched encryption passwords and path names', async () => {
  const signal = new AbortController().signal
  await expect(
    runners['encrypt-text']({ input: 'hello', password: 'x', confirmation: 'y' }, [], signal),
  ).rejects.toThrow('match')
  expect(() => fromBase64('not a base64 message?')).toThrow('Base64')
  expect(safeFilename('../../folder/record.csv', 'sample')).toBe('record.csv')
  expect(safeFilename('..', '')).toBe('decrypted')
  const abort = new AbortController()
  abort.abort()
  await expect(seal(new Uint8Array(0), password, '', abort.signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
})
