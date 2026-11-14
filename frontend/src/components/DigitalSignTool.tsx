import { useEffect, useRef, useState } from 'react'
import { createCertificate, readCertificate, saveFile, signWithCertificate, verifySignatures } from '../lib/api'
import {
  CERTIFICATE_YEARS, describeCheck, formatDate, MAX_SIGN_TEXT, MIN_PASSPHRASE, newCertificateProblem, signerLabel, signTextProblem, STAMP_POSITIONS,
  type CertificateInfo, type NewCertificate, type SignatureCheck, type SignSettings, type StampPosition,
} from '../lib/certsign'
import { pickFiles } from '../lib/files'
import { useReceive } from '../lib/handoff'
import { formatSize, type PDFDocumentProxy } from '../lib/pdf'
import { listSignatures, type SavedSignature } from '../lib/signatureApi'
import { usePdfTask } from '../lib/usePdfTask'
import { useWindowDrop } from '../lib/windowDrop'
import { Dropzone } from './Dropzone'
import { PdfToolPreview } from './PdfToolPreview'
import { Button, DropOverlay, ErrorMessage, FIELD } from './ui'

const inspect = (file: File, _doc: PDFDocumentProxy, signal: AbortSignal) => verifySignatures(file, signal)
const TONES = {
  good: 'border-emerald-300 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30',
  warn: 'border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30',
  bad: 'border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/30',
}

function SignatureCheckList({ checks, label }: { checks: readonly SignatureCheck[]; label: string }) {
  return <section aria-label={label} className="space-y-2">
    <h2 className="font-medium">{label}</h2>
    <ol className="space-y-2">
      {checks.map((check) => {
        const verdict = describeCheck(check)
        const details = [formatDate(check.signedAt) && `Signed ${formatDate(check.signedAt)}`, check.reason && `Reason: ${check.reason}`, check.location && `Location: ${check.location}`].filter(Boolean)
        return <li key={check.field} className={`rounded-lg border px-3 py-2.5 text-sm ${TONES[verdict.tone]}`}>
          <p className="font-medium">{verdict.title}{check.certified && ' · Certified'}</p>
          {check.name && <p>{signerLabel(check)}{check.organization ? `, ${check.organization}` : ''}</p>}
          {details.length > 0 && <p className="text-zinc-600 dark:text-zinc-400">{details.join(' · ')}</p>}
          <p className="text-zinc-600 dark:text-zinc-400">{verdict.detail}</p>
        </li>
      })}
    </ol>
  </section>
}

function CertificateSummary({ info }: { info: CertificateInfo }) {
  const problems = [info.expired && `It expired on ${formatDate(info.validUntil)}.`, info.notYetValid && `It isn’t valid until ${formatDate(info.validFrom)}.`,
    !info.canSign && 'It isn’t allowed to make digital signatures.'].filter(Boolean)
  return <div role="status" className="rounded-lg border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-900">
    <p className="font-medium">{signerLabel(info)}</p>
    {info.organization && <p className="text-zinc-600 dark:text-zinc-400">{info.organization}</p>}
    <p className="text-zinc-500">{info.selfSigned ? 'Self-signed' : `Issued by ${info.issuer}`} · valid until {formatDate(info.validUntil)}</p>
    {problems.length > 0 && <p className="mt-1 text-red-700 dark:text-red-300">This certificate can’t be used: {problems.join(' ')}</p>}
  </div>
}

export function DigitalSignTool({ active = true }: { active?: boolean }) {
  const [certificate, setCertificate] = useState<File | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [info, setInfo] = useState<CertificateInfo | null>(null)
  const [certVersion, setCertVersion] = useState(0)
  const [checking, setChecking] = useState(false)
  const [certError, setCertError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [request, setRequest] = useState<NewCertificate>({ name: '', email: '', organization: '', years: 3, passphrase: '' })
  const [confirmation, setConfirmation] = useState('')
  const [created, setCreated] = useState<File | null>(null)
  const [reason, setReason] = useState('')
  const [location, setLocation] = useState('')
  const [contact, setContact] = useState('')
  const [showStamp, setShowStamp] = useState(true)
  const [stampPage, setStampPage] = useState<number | null>(null)
  const [position, setPosition] = useState<StampPosition>('bottom-right')
  const [image, setImage] = useState('')
  const [certify, setCertify] = useState(false)
  const [library, setLibrary] = useState<SavedSignature[]>([])
  const [page, setPage] = useState(1)
  const [made, setMade] = useState<{ file: File; checks: SignatureCheck[] } | null>(null)
  const certInput = useRef<HTMLInputElement>(null)

  const settings: SignSettings = {
    reason: reason.trim(), location: location.trim(), contact: contact.trim(), certify,
    visible: showStamp ? { page: stampPage ?? 1, position, image: image || null } : null,
  }
  const task = usePdfTask(inspect, JSON.stringify([settings, certVersion]))

  useEffect(() => {
    const controller = new AbortController()
    listSignatures(controller.signal).then(setLibrary).catch(() => setLibrary([]))
    return () => controller.abort()
  }, [])

  function take(files: File[]) {
    const [file] = pickFiles(files, 'pdf').wanted
    if (!file) return
    setMade(null); setPage(1); setStampPage(null); setCertify(false)
    void task.open(file, (_data, doc) => setStampPage(doc.numPages))
  }
  const dragging = useWindowDrop(take, active)
  useReceive('digital-sign', take)

  function forgetCertificate() { task.invalidate(); setInfo(null); setCertVersion((n) => n + 1); setCertError(null) }
  function chooseCertificate(file: File | null) { forgetCertificate(); setCertificate(file); setCreated(null) }
  async function openCertificate(file = certificate, password = passphrase) {
    if (!file || checking) return
    setChecking(true); setCertError(null)
    try { setInfo(await readCertificate(file, password)); setCertVersion((n) => n + 1) }
    catch (reason) { setInfo(null); setCertError((reason as Error).message) }
    finally { setChecking(false) }
  }
  async function create() {
    if (checking || newCertificateProblem(request, confirmation)) return
    setChecking(true); setCertError(null)
    try {
      const file = await createCertificate(request)
      setCreated(file); setCertificate(file); setPassphrase(request.passphrase); setCreating(false)
      setChecking(false)
      await openCertificate(file, request.passphrase)
    } catch (reason) { setCertError((reason as Error).message) }
    finally { setChecking(false) }
  }
  function change<T>(set: (value: T) => void) { return (value: T) => { task.invalidate(); set(value) } }

  const overlay = dragging && <DropOverlay label="Drop a PDF to sign with a certificate" />
  if (!task.file) return <>{overlay}<Dropzone title="Choose a PDF to sign with a certificate, or to check its signatures" onFiles={take} /></>

  const total = task.doc?.numPages ?? 0
  const existing = task.data?.signatures ?? []
  const usable = !!info && !info.expired && !info.notYetValid && info.canSign
  const textProblem = signTextProblem(settings)
  const createProblem = newCertificateProblem(request, confirmation)
  const lockedByCertification = existing.some((check) => check.certified)
  const checks = made && task.result?.file === made.file ? made.checks : null

  return (
    <div className="space-y-5">
      {overlay}
      <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="min-w-0">
          <p className="truncate font-medium">{task.file.name}</p>
          <p className="text-sm text-zinc-500">{task.doc ? `${total} ${total === 1 ? 'page' : 'pages'} · ` : ''}{formatSize(task.file.size)}{task.data && ` · ${existing.length ? `${existing.length} ${existing.length === 1 ? 'signature' : 'signatures'}` : 'not signed'}`}</p>
        </div>
        <button type="button" onClick={() => { setMade(null); task.clear() }} className="shrink-0 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">Choose another file</button>
      </div>
      {!task.doc && !task.error && <p role="status" className="text-sm text-zinc-500">Checking signatures…</p>}
      {task.error && <ErrorMessage>{task.error}</ErrorMessage>}

      {task.doc && task.data && <>
        {existing.length > 0 && <SignatureCheckList checks={existing} label="Signatures in this PDF" />}
        {lockedByCertification && <p className="text-sm text-amber-700 dark:text-amber-400">This PDF is certified. Depending on what its certification allows, another signature may be reported as a change it doesn’t permit.</p>}

        <section aria-label="Certificate" className="space-y-3">
          <h2 className="font-medium">Your certificate</h2>
          <fieldset disabled={checking || task.busy} className="space-y-3 disabled:opacity-60">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => certInput.current?.click()} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700">{certificate ? 'Choose another certificate' : 'Choose a certificate file'}</button>
              <input ref={certInput} type="file" hidden accept=".p12,.pfx,application/x-pkcs12" onChange={(e) => { chooseCertificate(e.target.files?.[0] ?? null); e.target.value = '' }} />
              {certificate && <span className="truncate text-sm text-zinc-600 dark:text-zinc-400">{certificate.name}</span>}
            </div>
            {certificate && !created && <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 text-sm font-medium">Certificate password
                <input type="password" autoComplete="off" value={passphrase} onChange={(e) => { forgetCertificate(); setPassphrase(e.target.value) }}
                  onKeyDown={(e) => { if (e.key === 'Enter') void openCertificate() }} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`} />
              </label>
              <Button className="!w-auto" onClick={() => void openCertificate()}>{checking ? 'Opening…' : 'Use certificate'}</Button>
            </div>}
            {!creating && <p className="text-sm text-zinc-500">A .p12 or .pfx file holds your certificate and its private key. No certificate?{' '}
              <button type="button" onClick={() => setCreating(true)} className="text-rose-600 hover:underline dark:text-rose-400">Create one on this computer</button>.</p>}
          </fieldset>
          {creating && <fieldset disabled={checking} className="space-y-3 rounded-lg border border-zinc-200 p-3 disabled:opacity-60 dark:border-zinc-800">
            <legend className="px-1 text-sm font-medium">New self-signed certificate</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">Your name<input value={request.name} maxLength={64} onChange={(e) => setRequest({ ...request, name: e.target.value })} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`} /></label>
              <label className="text-sm font-medium">Email (optional)<input type="email" value={request.email} maxLength={128} onChange={(e) => setRequest({ ...request, email: e.target.value })} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`} /></label>
              <label className="text-sm font-medium">Organization (optional)<input value={request.organization} maxLength={64} onChange={(e) => setRequest({ ...request, organization: e.target.value })} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`} /></label>
              <label className="text-sm font-medium">Valid for<select value={request.years} onChange={(e) => setRequest({ ...request, years: Number(e.target.value) })} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`}>
                {CERTIFICATE_YEARS.map((years) => <option key={years} value={years}>{years} {years === 1 ? 'year' : 'years'}</option>)}
              </select></label>
              <label className="text-sm font-medium">Certificate password<input type="password" autoComplete="new-password" value={request.passphrase} onChange={(e) => setRequest({ ...request, passphrase: e.target.value })} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`} /></label>
              <label className="text-sm font-medium">Confirm password<input type="password" autoComplete="new-password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`} /></label>
            </div>
            <p className="text-sm text-zinc-500">At least {MIN_PASSPHRASE} characters. The password protects the private key in the certificate file; pdfer doesn’t keep either.</p>
            {(request.name || request.passphrase || confirmation) && createProblem && <p className="text-sm text-amber-700 dark:text-amber-400">{createProblem}</p>}
            <div className="flex flex-wrap gap-2">
              <Button className="!w-auto" disabled={!!createProblem} onClick={() => void create()}>{checking ? 'Creating…' : 'Create certificate'}</Button>
              <button type="button" onClick={() => setCreating(false)} className="text-sm text-zinc-500 hover:underline">Cancel</button>
            </div>
          </fieldset>}
          {certError && <ErrorMessage>{certError}</ErrorMessage>}
          {info && <CertificateSummary info={info} />}
          {created && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm dark:border-amber-900 dark:bg-amber-950/30">
            <p className="min-w-0 flex-1">Download your new certificate to sign again later. Keep it and its password safe: anyone with both can sign as you.</p>
            <button type="button" onClick={() => saveFile(created)} className="shrink-0 rounded-md bg-rose-600 px-3 py-1.5 font-medium text-white hover:bg-rose-700">Download {created.name}</button>
          </div>}
          {info?.selfSigned && <p className="text-sm text-zinc-500">PDF readers will show that the document hasn’t changed since you signed it. Because the certificate is self-signed, they will also say the signer’s identity can’t be confirmed, unless the reader is set to trust your certificate.</p>}
        </section>

        <fieldset disabled={task.busy} className="space-y-3 disabled:opacity-60">
          <legend className="mb-2 font-medium">Signature</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-sm font-medium">Reason (optional)<input value={reason} maxLength={MAX_SIGN_TEXT} placeholder="I approve this document" onChange={(e) => change(setReason)(e.target.value)} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`} /></label>
            <label className="text-sm font-medium">Location (optional)<input value={location} maxLength={MAX_SIGN_TEXT} onChange={(e) => change(setLocation)(e.target.value)} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`} /></label>
            <label className="text-sm font-medium">Contact (optional)<input value={contact} maxLength={MAX_SIGN_TEXT} onChange={(e) => change(setContact)(e.target.value)} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`} /></label>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showStamp} onChange={(e) => change(setShowStamp)(e.target.checked)} className="accent-rose-600" />Show the signature on a page</label>
          {showStamp && <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-sm font-medium">Page<select value={stampPage ?? 1} onChange={(e) => change(setStampPage)(Number(e.target.value))} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`}>
              {Array.from({ length: total }, (_, i) => <option key={i} value={i + 1}>Page {i + 1}{i + 1 === total && total > 1 ? ' (last)' : ''}</option>)}
            </select></label>
            <label className="text-sm font-medium">Position<select value={position} onChange={(e) => change(setPosition)(e.target.value as StampPosition)} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`}>
              {STAMP_POSITIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select></label>
            <label className="text-sm font-medium">Signature image<select value={image} onChange={(e) => change(setImage)(e.target.value)} className={`${FIELD} mt-1 block w-full px-3 py-2 font-normal`}>
              <option value="">None, text only</option>
              {library.map((saved) => <option key={saved.id} value={saved.id}>{saved.name}</option>)}
            </select></label>
          </div>}
          {showStamp && !library.length && <p className="text-sm text-zinc-500">To show your handwritten signature beside the text, save one in Signatures first.</p>}
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={certify} disabled={existing.length > 0} onChange={(e) => change(setCertify)(e.target.checked)} className="mt-0.5 accent-rose-600" />
            <span>Certify the document and allow no further changes<span className="block text-zinc-500">{existing.length ? 'Only the first signature can certify a document.' : 'Readers will report any later change, including another signature, as not allowed.'}</span></span></label>
        </fieldset>

        <p className="text-sm text-zinc-500">Sign last. Changing the PDF in another pdfer tool afterwards rewrites it and breaks the signature; filling in forms or adding signatures in a PDF reader keeps it valid. The signing time comes from this computer’s clock, and nothing is sent to a timestamp or certificate service.</p>
        {textProblem && <ErrorMessage>{textProblem}</ErrorMessage>}
        <Button disabled={task.busy || !usable || !certificate || !!textProblem} onClick={() => void task.preview(async (file, signal) => {
          const output = await signWithCertificate(file, certificate!, passphrase, settings, signal)
          const result = await verifySignatures(output, signal)
          setMade({ file: output, checks: result.signatures })
          setPage(settings.visible?.page ?? 1)
          return output
        })}>{task.busy ? 'Signing…' : !info ? 'Choose a certificate first' : 'Sign PDF'}</Button>
        {task.busy && <button type="button" onClick={task.cancel} className="text-sm text-zinc-500">Cancel</button>}
        {task.cancelled && <p role="status" className="text-sm text-zinc-500">Signing cancelled.</p>}
        {task.result && checks && <SignatureCheckList checks={checks} label="Signatures in the signed copy" />}
        {task.result && <PdfToolPreview result={task.result} from="digital-sign" page={page} onPage={setPage} onDismiss={task.dismiss} />}
      </>}
    </div>
  )
}
