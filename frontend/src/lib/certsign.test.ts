import { describe, expect, it } from 'vitest'
import { describeCheck, newCertificateProblem, signerLabel, signTextProblem, type SignatureCheck } from './certsign'

const check = (extra: Partial<SignatureCheck>): SignatureCheck => ({
  field: 'Signature1', reason: null, location: null, certified: false, intact: true, wholeFile: true, changes: 'none',
  allowed: true, trusted: false, selfSigned: true, name: 'Jane', email: null, error: null, ...extra,
})

describe('describeCheck', () => {
  it('calls an untouched signature valid and explains why identity is unconfirmed', () => {
    expect(describeCheck(check({}))).toEqual({ tone: 'good', title: 'Valid: unchanged since signing', detail: 'The certificate is self-signed, so pdfer can’t confirm who the signer is.' })
    expect(describeCheck(check({ selfSigned: false })).detail).toContain('doesn’t check certificates against trusted authorities')
    expect(describeCheck(check({ trusted: true })).detail).toBe('The signer’s certificate is trusted.')
  })
  it('separates later signatures, comments, other changes and broken signatures', () => {
    expect(describeCheck(check({ wholeFile: false, changes: 'form-filling' })).title).toBe('Valid: later signatures or form entries were added')
    expect(describeCheck(check({ wholeFile: false, changes: 'annotations' })).tone).toBe('warn')
    expect(describeCheck(check({ wholeFile: false, changes: 'other' })).title).toContain('Valid for an earlier version')
    expect(describeCheck(check({ wholeFile: false, changes: 'form-filling', allowed: false })).tone).toBe('bad')
    expect(describeCheck(check({ intact: false })).title).toBe('Invalid: the signed content was changed')
    expect(describeCheck(check({ intact: false, error: 'Damaged.' }))).toEqual({ tone: 'bad', title: 'Couldn’t be checked', detail: 'Damaged.' })
  })
})

it('checks certificate requests and signature text', () => {
  const request = { name: 'Jane Doe', email: '', organization: '', years: 3, passphrase: 'long enough' }
  expect(newCertificateProblem(request, 'long enough')).toBeNull()
  expect(newCertificateProblem({ ...request, name: ' ' }, 'long enough')).toBe('Enter the name to sign with.')
  expect(newCertificateProblem({ ...request, email: 'jane' }, 'long enough')).toBe('Enter a valid email address, or leave it empty.')
  expect(newCertificateProblem({ ...request, passphrase: 'short' }, 'short')).toBe('Use a certificate password of at least 8 characters.')
  expect(newCertificateProblem(request, 'different')).toBe('The passwords don’t match.')
  expect(signTextProblem({ reason: 'x'.repeat(201), location: '', contact: '' })).toBe('Reason must be at most 200 characters.')
  expect(signerLabel({ name: 'Jane', email: 'jane@example.com' })).toBe('Jane <jane@example.com>')
})
