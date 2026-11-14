// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HandoffContext } from '../lib/handoff'
import type { CertificateInfo, SignatureCheck } from '../lib/certsign'
import { DigitalSignTool } from './DigitalSignTool'

const mocks = vi.hoisted(() => ({ verify: vi.fn(), read: vi.fn(), create: vi.fn(), sign: vi.fn(), save: vi.fn(), list: vi.fn(), load: vi.fn(), cancel: vi.fn(), send: vi.fn() }))
vi.mock('../lib/api', async (original) => ({
  ...await original<typeof import('../lib/api')>(),
  verifySignatures: mocks.verify, readCertificate: mocks.read, createCertificate: mocks.create, signWithCertificate: mocks.sign, saveFile: mocks.save,
}))
vi.mock('../lib/signatureApi', () => ({ listSignatures: mocks.list }))
vi.mock('../lib/pdf', () => ({ closePdf: vi.fn(), formatSize: () => '1 KB' }))
vi.mock('../lib/usePdfLoader', () => ({ usePdfLoader: () => ({ load: mocks.load, cancel: mocks.cancel }) }))
vi.mock('./DocumentPreview', () => ({ DocumentPreview: ({ doc, onReady }: { doc: never; onReady: (doc: never) => void }) => <button onClick={() => onReady(doc)}>Render output page</button> }))
vi.mock('./Dropzone', () => ({ Dropzone: ({ onFiles }: { onFiles: (files: File[]) => void }) => <button onClick={() => onFiles([new File(['pdf'], 'Contract.pdf', { type: 'application/pdf' })])}>Choose fixture</button> }))

let root: Root, container: HTMLDivElement
const info: CertificateInfo = { name: 'Jane Doe', email: 'jane@example.com', organization: null, issuer: 'Jane Doe', selfSigned: true,
  validFrom: '2026-01-01T00:00:00+00:00', validUntil: '2029-01-01T00:00:00+00:00', expired: false, notYetValid: false, canSign: true }
const signed: SignatureCheck = { ...info, field: 'Signature1', reason: 'Agreed', location: null, certified: false, intact: true, wholeFile: true,
  changes: 'none', allowed: true, trusted: false, signedAt: '2026-11-14T10:00:00+00:00', error: null }
function button(text: string) {
  const match = [...container.querySelectorAll('button')].find((node) => node.textContent === text)
  if (!match) throw new Error(`Missing button: ${text}; have ${[...container.querySelectorAll('button')].map((node) => node.textContent).join(' | ')}`)
  return match
}
function field(label: string) {
  return [...container.querySelectorAll('label')].find((node) => node.textContent?.startsWith(label))!.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!
}
async function type(input: HTMLInputElement | HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  })
}
async function chooseCertificate(file = new File(['p12'], 'jane.p12')) {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
}

beforeEach(() => {
  vi.resetAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  mocks.load.mockResolvedValue({ numPages: 3 })
  mocks.verify.mockResolvedValue({ signatures: [] })
  mocks.list.mockResolvedValue([{ id: 'sig-1', name: 'My signature', width: 300, height: 100, created_at: '' }])
  mocks.read.mockResolvedValue(info)
  mocks.sign.mockResolvedValue(new File(['signed'], 'Contract_signed.pdf', { type: 'application/pdf' }))
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

async function open() {
  await act(async () => root.render(<HandoffContext value={{ delivery: null, send: mocks.send }}><DigitalSignTool /></HandoffContext>))
  await act(async () => button('Choose fixture').click())
}

it('opens a certificate with its password and signs with a visible stamp on the last page', async () => {
  await open()
  expect(container.textContent).toContain('not signed')
  expect(button('Choose a certificate first').disabled).toBe(true)
  await chooseCertificate()
  await type(field('Certificate password') as HTMLInputElement, 'secret pass')
  await act(async () => button('Use certificate').click())
  expect(mocks.read).toHaveBeenCalledWith(expect.objectContaining({ name: 'jane.p12' }), 'secret pass')
  expect(container.textContent).toContain('Jane Doe <jane@example.com>')
  expect(container.textContent).toContain('Self-signed · valid until')
  await type(field('Reason') as HTMLInputElement, 'Agreed')
  await type(field('Signature image'), 'sig-1')
  mocks.verify.mockResolvedValue({ signatures: [signed] })
  await act(async () => button('Sign PDF').click())
  const [, certificate, passphrase, settings] = mocks.sign.mock.calls[0]
  expect(certificate.name).toBe('jane.p12')
  expect(passphrase).toBe('secret pass')
  expect(settings).toEqual({ reason: 'Agreed', location: '', contact: '', certify: false, visible: { page: 3, position: 'bottom-right', image: 'sig-1' } })
  const output = container.querySelector('[aria-label="Signatures in the signed copy"]')!.textContent
  expect(output).toContain('Valid: unchanged since signing')
  expect(output).toContain('Reason: Agreed')
  await act(async () => button('Render output page').click())
  expect(container.textContent).toContain('Download PDF')
  // Another password means the certificate must be opened again, and the result is gone.
  await type(field('Certificate password') as HTMLInputElement, 'other')
  expect(container.textContent).not.toContain('Download PDF')
  expect(button('Choose a certificate first').disabled).toBe(true)
})

it('creates a self-signed certificate, offers it for download, and uses it', async () => {
  const p12 = new File(['p12'], 'Jane Doe.p12', { type: 'application/x-pkcs12' })
  mocks.create.mockResolvedValue(p12)
  await open()
  await act(async () => button('Create one on this computer').click())
  await type(field('Your name') as HTMLInputElement, 'Jane Doe')
  await type(field('Certificate password') as HTMLInputElement, 'long enough')
  expect(container.textContent).toContain('The passwords don’t match.')
  await type(field('Confirm password') as HTMLInputElement, 'long enough')
  await act(async () => button('Create certificate').click())
  expect(mocks.create).toHaveBeenCalledWith({ name: 'Jane Doe', email: '', organization: '', years: 3, passphrase: 'long enough' })
  expect(mocks.read).toHaveBeenCalledWith(p12, 'long enough')
  await act(async () => button('Download Jane Doe.p12').click())
  expect(mocks.save).toHaveBeenCalledWith(p12)
  expect(button('Sign PDF').disabled).toBe(false)
})

it('shows existing signatures, blocks certifying a signed PDF, and refuses unusable certificates', async () => {
  mocks.verify.mockResolvedValue({ signatures: [{ ...signed, wholeFile: false, changes: 'other' }] })
  mocks.read.mockResolvedValue({ ...info, expired: true })
  await open()
  expect(container.querySelector('[aria-label="Signatures in this PDF"]')!.textContent).toContain('Valid for an earlier version')
  expect(field('Certify the document').disabled).toBe(true)
  await chooseCertificate()
  await act(async () => button('Use certificate').click())
  expect(container.textContent).toContain('This certificate can’t be used: It expired on')
  expect(button('Sign PDF').disabled).toBe(true)
  mocks.read.mockRejectedValue(new Error('The certificate password is incorrect.'))
  await act(async () => button('Use certificate').click())
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('The certificate password is incorrect.')
})
