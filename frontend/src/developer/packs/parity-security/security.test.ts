import { expect, it } from 'vitest'
import { createHmac, createPrivateKey, createPublicKey } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { inspectToken, passwords, redact } from './client'
import { exportPair, generatePair, type KeyAlgorithm } from './keys'

it.each(['RSA', 'ECDSA P-256', 'ECDSA P-384', 'Ed25519'] as KeyAlgorithm[])('exports interoperable %s public/private pairs', async algorithm => {
  const pair = await generatePair(algorithm, 2048)
  const pem = await exportPair(pair, 'PEM'), jwk = await exportPair(pair, 'JWK'), ssh = await exportPair(pair, 'OpenSSH')
  const publicJwk = createPublicKey(createPrivateKey(pem.private)).export({ format: 'jwk' })
  expect(createPublicKey(pem.public).export({ format: 'jwk' })).toEqual(publicJwk)
  expect(JSON.parse(jwk.public)).toMatchObject(publicJwk)
  expect(createPublicKey(createPrivateKey({ key: JSON.parse(jwk.private), format: 'jwk' })).export({ format: 'jwk' })).toEqual(publicJwk)
  if (spawnSync('ssh-keygen', ['-?']).error) return
  const dir = await mkdtemp(path.join(tmpdir(), 'pdfer-generated-'))
  try {
    const file = path.join(dir, 'key')
    await writeFile(file, ssh.private, { mode: 0o600 })
    const command = spawnSync('ssh-keygen', ['-y', '-P', '', '-f', file], { encoding: 'utf8' })
    expect(command.status, command.stderr).toBe(0)
    expect(command.stdout.trim()).toBe(ssh.public.trim())
  } finally { await rm(dir, { recursive: true, force: true }) }
})
it('shows entropy for the actual set of unique code points', () => {
  const result = passwords({ custom: 'a😀a😀', length: '100', quantity: '2' })
  expect(result.rows).toContainEqual(['Entropy per password', '100.0 bits'])
  expect(result.text!.split('\n').every(s => Array.from(s).length === 100 && /^[a😀]+$/u.test(s))).toBe(true)
  expect(() => passwords({ custom: 'O0', ambiguous: 'Yes', length: '4', quantity: '1' })).toThrow()
})
it('masks all requested classes and literal names in one pass', () => {
  const v = { input: 'A. Li: A.Li@email.test, +1 (604) 555-0102, 4111 1111 1111 1111.\n2026-01-15', names: 'A. Li', emails: 'Yes', phones: 'Yes', cards: 'Yes', style: 'Category label' }
  expect(redact(v).text).toBe('[NAME]: [EMAIL], [PHONE], [CARD].\n2026-01-15')
  expect(redact({ ...v, phones: 'No' }).text).toContain('+1 (604) 555-0102')
})
const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url')
it('distinguishes time validity from signature verification at exact boundaries', async () => {
  const jwt = (claims: unknown) => {
    const signed = b64({ alg: 'HS256' }) + '.' + b64(claims)
    return signed + '.' + createHmac('sha256', 'example secret').update(signed).digest('base64url')
  }
  const v = { input: jwt({ nbf: 10, exp: 20, iat: 9 }), verify: 'HS256', secret: 'example secret' }
  expect((await inspectToken(v, 10)).rows).toEqual(expect.arrayContaining([['Time claims', 'Active'], ['Signature', 'Verified']]))
  expect((await inspectToken(v, 9)).rows?.[0][1]).toBe('Not yet valid')
  expect((await inspectToken(v, 20)).rows?.[0][1]).toBe('Expired')
  expect((await inspectToken({ ...v, secret: 'incorrect' }, 15)).rows?.[1][1]).toBe('Invalid signature')
  await expect(inspectToken({ ...v, input: jwt({ exp: '20' }) })).rejects.toThrow('NumericDate')
})
