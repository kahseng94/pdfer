// Certificate (cryptographic) signatures: what a certificate says, signing settings, and how to describe a check.

export type CertificateInfo = {
  name: string
  email: string | null
  organization: string | null
  issuer: string
  selfSigned: boolean
  validFrom: string
  validUntil: string
  expired: boolean
  notYetValid: boolean
  canSign: boolean
}

export type SignatureCheck = Partial<CertificateInfo> & {
  field: string
  reason: string | null
  location: string | null
  certified: boolean
  intact: boolean
  signedAt?: string | null
  wholeFile?: boolean
  /** What changed in later revisions: none, form filling (including later signatures), comments, or anything else. */
  changes?: 'none' | 'form-filling' | 'annotations' | 'other'
  allowed?: boolean
  trusted?: boolean
  error: string | null
}
export type SignatureChecks = { signatures: SignatureCheck[] }

export type StampPosition = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'
export const STAMP_POSITIONS: { value: StampPosition; label: string }[] = [
  { value: 'bottom-right', label: 'Bottom right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'top-left', label: 'Top left' },
]

export type SignSettings = {
  reason: string
  location: string
  contact: string
  certify: boolean
  visible: { page: number; position: StampPosition; image: string | null } | null
}

export type NewCertificate = { name: string; email: string; organization: string; years: number; passphrase: string }
export const CERTIFICATE_YEARS = [1, 2, 3, 5, 10]
export const MIN_PASSPHRASE = 8
export const MAX_SIGN_TEXT = 200

/** Why the certificate request can't be made, or null. */
export function newCertificateProblem(request: NewCertificate, confirmation: string): string | null {
  if (!request.name.trim()) return 'Enter the name to sign with.'
  if (request.name.trim().length > 64) return 'Use a name of at most 64 characters.'
  if (request.email.trim() && !/^[^\s@]+@[^\s@]+$/.test(request.email.trim())) return 'Enter a valid email address, or leave it empty.'
  if (request.passphrase.length < MIN_PASSPHRASE) return `Use a certificate password of at least ${MIN_PASSPHRASE} characters.`
  if (request.passphrase !== confirmation) return 'The passwords don’t match.'
  return null
}

/** Why the reason, location or contact can't be used, or null. */
export function signTextProblem(settings: Pick<SignSettings, 'reason' | 'location' | 'contact'>): string | null {
  for (const [label, value] of [['Reason', settings.reason], ['Location', settings.location], ['Contact', settings.contact]] as const) {
    if (value.length > MAX_SIGN_TEXT) return `${label} must be at most ${MAX_SIGN_TEXT} characters.`
  }
  return null
}

export function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function signerLabel(info: Pick<CertificateInfo, 'name' | 'email'> | Partial<CertificateInfo>): string {
  return info.email ? `${info.name} <${info.email}>` : info.name ?? 'Unknown signer'
}

/** A one-line verdict and an explanation for a checked signature. */
export function describeCheck(check: SignatureCheck): { tone: 'good' | 'warn' | 'bad'; title: string; detail: string } {
  if (check.error) return { tone: 'bad', title: 'Couldn’t be checked', detail: check.error }
  if (!check.intact) return { tone: 'bad', title: 'Invalid: the signed content was changed', detail: 'The document no longer matches what was signed, or the signature is damaged.' }
  const identity = check.trusted ? 'The signer’s certificate is trusted.'
    : check.selfSigned ? 'The certificate is self-signed, so pdfer can’t confirm who the signer is.'
      : 'pdfer doesn’t check certificates against trusted authorities, so it can’t confirm who the signer is.'
  if (check.wholeFile || check.changes === 'none') return { tone: 'good', title: 'Valid: unchanged since signing', detail: identity }
  if (check.allowed === false) return { tone: 'bad', title: 'Changed in a way the certification doesn’t allow', detail: `Content was changed after this signature. ${identity}` }
  if (check.changes === 'form-filling') return { tone: 'good', title: 'Valid: later signatures or form entries were added', detail: identity }
  if (check.changes === 'annotations') return { tone: 'warn', title: 'Valid, but comments were added after signing', detail: identity }
  return { tone: 'warn', title: 'Valid for an earlier version: the document was changed after signing', detail: `What was signed is intact, but later changes aren’t covered by this signature. ${identity}` }
}
