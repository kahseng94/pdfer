import { expect, it } from 'vitest'
import { compareBytes, fileType, findBytes, needleBytes, readOffset } from './bytes'
import { runners } from './client'

const signal = new AbortController().signal
it('searches the entire file across read boundaries, including overlapping matches', async () => {
  const at = 1024 * 1024 - 1
  const f = new Blob([new Uint8Array(at), 'ababab'])
  expect(await findBytes(f, needleBytes('61 62 61 62', 'Hex'), 0, f.size, signal)).toBe(at)
  expect(await findBytes(f, needleBytes('abab', 'Text'), at + 1, f.size, signal)).toBe(at + 2)
  expect(await findBytes(f, new Uint8Array([255]), 0, f.size, signal)).toBe(-1)
  expect(() => needleBytes('af 4', 'Hex')).toThrow()
  expect(readOffset('0x0f', 16)).toBe(15)
  expect(() => readOffset('16', 16)).toThrow()
})
it('counts both mismatched and absent bytes and shows the first neighborhood', async () => {
  const left = new File(['abc'], 'one'), right = new File(['aBcde'], 'two')
  expect(await compareBytes(left, right, signal)).toEqual({ count: 3, first: 1 })
  const result = await runners['file-compare']({}, [left, right], signal)
  expect(result.rows?.[1]).toEqual(['0x00000001', '62', '42', 'Different'])
  expect(result.rows?.[4]).toContain('EOF')
  expect(await compareBytes(left, left, signal)).toEqual({ count: 0, first: null })
  expect(await compareBytes(new Blob([]), right, signal)).toEqual({ count: 5, first: 0 })
})
it('distinguishes signatures, textual structure and unknown binary data', () => {
  expect(fileType(needleBytes('89504e470d0a1a0a', 'Hex'))[1]).toBe('image/png')
  expect(fileType(new TextEncoder().encode('RIFFxxxxWAVE'))[1]).toBe('audio/wav')
  expect(fileType(new TextEncoder().encode('<svg viewBox="0 0 1 1">'))[1]).toBe('image/svg+xml')
  expect(fileType(new Uint8Array([0, 255]))[0]).toBe('Unknown binary')
})
