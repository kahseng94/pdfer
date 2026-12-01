import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { stampPdf } from '../lib/api'
import { pickFiles } from '../lib/files'
import { useReceive } from '../lib/handoff'
import { pdfPassword } from '../lib/passwords'
import { closePdf, formatSize, type PDFDocumentProxy } from '../lib/pdf'
import { pagesIn, parseSpec, toSpec } from '../lib/ranges'
import { useResult } from '../lib/result'
import { DEFAULT_IMAGE_WATERMARK, DEFAULT_NUMBERS, DEFAULT_WATERMARK, MAX_WATERMARK_IMAGE_BYTES, NUMBER_FORMATS, STAMP_POSITIONS, numberText, stampProblem, type ImageWatermarkSettings, type NumberSettings, type StampPosition, type StampSettings, type StampStyle, type WatermarkSettings } from '../lib/stamps'
import { checkProjectPages, type ProjectStates } from '../lib/projects'
import { useProject } from '../lib/useProject'
import { usePdfLoader } from '../lib/usePdfLoader'
import { useWindowDrop } from '../lib/windowDrop'
import { DocumentPreview } from './DocumentPreview'
import { ProjectControls } from './ProjectControls'
import { Dropzone } from './Dropzone'
import { CheckIcon } from './icons'
import { PageThumbnail } from './PageThumbnail'
import { ResultCard } from './ResultCard'
import { Button, DropOverlay, ErrorMessage, FIELD } from './ui'
import { BatesFields } from './BatesFields'

type Preview = { file: File; doc: PDFDocumentProxy }

export function StampTool({ active = true }: { active?: boolean }) {
  const [file, setFile] = useState<File | null>(null)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [spec, setSpec] = useState('')
  const [numbersOn, setNumbersOn] = useState(true)
  const [watermarkOn, setWatermarkOn] = useState(false)
  const [numbers, setNumbers] = useState<NumberSettings>({ ...DEFAULT_NUMBERS })
  const [watermark, setWatermark] = useState<WatermarkSettings>({ ...DEFAULT_WATERMARK })
  const [imageOn, setImageOn] = useState(false)
  const [image, setImage] = useState<ImageWatermarkSettings>({ ...DEFAULT_IMAGE_WATERMARK })
  const [picture, setPicture] = useState<{ file: File; url: string } | null>(null)
  const pictureRef = useRef(picture)
  const imageFile = picture?.file ?? null
  const imageInput = useRef<HTMLInputElement>(null)
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rendered, setRendered] = useState<PDFDocumentProxy | null>(null)
  const [hasPreview, setHasPreview] = useState(false)
  const documentRef = useRef<PDFDocumentProxy | null>(null)
  const previewDoc = useRef<PDFDocumentProxy | null>(null)
  const version = useRef(0)
  const pending = useRef<AbortController | null>(null)
  const loader = usePdfLoader()
  const settings: StampSettings = { pages: spec, numbers: numbersOn ? numbers : null, watermark: watermarkOn ? watermark : null, image: imageOn ? image : null }
  const result = useResult<Preview>([file, JSON.stringify(settings), imageOn ? imageFile : null])
  const total = doc?.numPages ?? 0
  const selection = useMemo(() => parseSpec(spec, total), [spec, total])
  const selected = useMemo(() => pagesIn(selection.ranges), [selection.ranges])
  const problem = stampProblem(settings, total) ?? (imageOn ? imageFileProblem(imageFile) : null)
  const onReady = useCallback((ready: PDFDocumentProxy | null) => setRendered(ready), [])

  useEffect(() => () => {
    version.current += 1
    pending.current?.abort()
    closePdf(documentRef.current)
    closePdf(previewDoc.current)
    if (pictureRef.current) URL.revokeObjectURL(pictureRef.current.url)
  }, [])

  /** Show `next` as the watermark picture, releasing the previous one's object URL. */
  function setImageFile(next: File | null) {
    if (pictureRef.current?.file === next) return
    if (pictureRef.current) URL.revokeObjectURL(pictureRef.current.url)
    pictureRef.current = next ? { file: next, url: URL.createObjectURL(next) } : null
    setPicture(pictureRef.current)
  }

  function cancelPreview() {
    pending.current?.abort()
    pending.current = null
    loader.cancel('preview')
    setBusy(false)
  }

  function dismissPreview() {
    result.clear()
    setHasPreview(false)
    closePdf(previewDoc.current)
    previewDoc.current = null
  }

  function reset() {
    version.current += 1
    cancelPreview()
    loader.cancel()
    closePdf(documentRef.current)
    documentRef.current = null
    dismissPreview()
    setDoc(null)
    setFile(null)
    setSpec('')
    setPage(1)
    setError(null)
    setRendered(null)
  }

  const project = useProject('stamps', file && doc ? { tool: 'stamps', file, state: { spec, numbersOn, watermarkOn, numbers, watermark, imageOn, image, imageFile, page } } : null,
    spec !== (total === 1 ? '1' : `1-${total}`) || !numbersOn || watermarkOn || imageOn
      || JSON.stringify(numbers) !== JSON.stringify(DEFAULT_NUMBERS) || JSON.stringify(watermark) !== JSON.stringify(DEFAULT_WATERMARK),
    (saved) => open(saved.file, saved.state))
  function chooseAnother() { if (project.canReplace()) { project.reset(); reset() } }

  async function open(next: File, saved?: ProjectStates['stamps']) {
    if (!saved) { if (!project.canReplace()) return false; project.reset() }
    reset()
    setNumbersOn(true); setWatermarkOn(false); setNumbers({ ...DEFAULT_NUMBERS }); setWatermark({ ...DEFAULT_WATERMARK })
    setImageOn(false); setImage({ ...DEFAULT_IMAGE_WATERMARK }); setImageFile(null)
    const current = version.current
    setFile(next)
    try {
      const loaded = await loader.load(next)
      if (version.current !== current) { closePdf(loaded); return false }
      if (saved) {
        try { checkProjectPages(saved, loaded.numPages) } catch (error) { closePdf(loaded); throw error }
      }
      documentRef.current = loaded
      setDoc(loaded)
      setSpec(saved?.spec ?? (loaded.numPages === 1 ? '1' : `1-${loaded.numPages}`))
      if (saved) {
        setNumbersOn(saved.numbersOn); setWatermarkOn(saved.watermarkOn); setNumbers(saved.numbers); setWatermark(saved.watermark); setPage(saved.page)
        setImageOn(saved.imageOn); setImage(saved.image); setImageFile(saved.imageFile)
      }
      return true
    } catch (err) {
      if (version.current === current) setError((err as Error).message)
      return false
    }
  }

  async function preview() {
    if (!file || !doc || busy || problem) return
    const controller = new AbortController()
    pending.current = controller
    const finish = result.begin()
    closePdf(previewDoc.current)
    previewDoc.current = null
    setBusy(true)
    setHasPreview(false)
    setError(null)
    try {
      const output = await stampPdf(file, settings, controller.signal, imageFile)
      if (controller.signal.aborted) return
      const renderedPdf = await loader.load(output, 'preview')
      if (controller.signal.aborted || pending.current !== controller) { closePdf(renderedPdf); return }
      previewDoc.current = renderedPdf
      setHasPreview(true)
      setPage((current) => selected.has(current) ? current : Math.min(...selected))
      finish({ file: output, doc: renderedPdf })
    } catch (err) {
      if (!controller.signal.aborted && pending.current === controller) setError((err as Error).message)
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false) }
    }
  }

  function toggle(number: number) {
    const next = new Set(selected)
    if (next.has(number)) next.delete(number)
    else next.add(number)
    setSpec(toSpec(next))
    setPage(number)
  }

  function chooseImage(next: File | undefined) {
    if (!next) return
    setImageFile(next)
    setImageOn(true)
  }

  function take(files: File[]) {
    const [next] = pickFiles(files, 'pdf').wanted
    if (next) void open(next)
    // With a PDF open, a dropped picture becomes the image watermark.
    else if (doc) chooseImage(pickFiles(files, 'image').wanted[0])
  }
  const dragging = useWindowDrop(take, active)
  useReceive('stamps', take)
  const overlay = dragging && <DropOverlay label="Drop a PDF to number or watermark" />
  if (!file) return <>{overlay}<Dropzone title="Choose a PDF to number or watermark" onFiles={take} /></>

  return (
    <div className="space-y-5">
      {overlay}
      <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="min-w-0">
          <p className="truncate font-medium">{file.name}</p>
          <p className="text-sm text-zinc-500">{doc ? `${total} ${total === 1 ? 'page' : 'pages'} · ` : ''}{formatSize(file.size)}</p>
          {doc && pdfPassword(file) && <p className="text-sm text-zinc-500">The saved PDF will keep this file’s password.</p>}
        </div>
        <button type="button" onClick={chooseAnother} className="shrink-0 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">Choose another file</button>
      </div>
      {!doc && !error && <p role="status" className="text-sm text-zinc-500">Opening PDF…</p>}

      {doc && <>
        <ProjectControls project={project} />
        <fieldset disabled={busy} className="space-y-5 disabled:opacity-60">
          <legend className="sr-only">Numbers and watermark settings</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            <FeatureToggle label="Page numbers" hint="Headers or footers on selected pages" checked={numbersOn} onChange={setNumbersOn} />
            <FeatureToggle label="Text watermark" hint="A translucent label on selected pages" checked={watermarkOn} onChange={setWatermarkOn} />
            <FeatureToggle label="Image watermark" hint="A logo or stamp picture on selected pages" checked={imageOn} onChange={setImageOn} />
          </div>
          {numbersOn && <div className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <h2 className="font-medium">Page numbers</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-sm">Number format<select aria-label="Number format" value={numbers.format} onChange={(e) => setNumbers({ ...numbers, format: e.target.value as NumberSettings['format'] })} className={`${FIELD} block w-full py-2`}>
                {NUMBER_FORMATS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
              <label className="space-y-1 text-sm">Number using<select aria-label="Number using" value={numbers.mode} onChange={(e) => setNumbers({ ...numbers, mode: e.target.value as NumberSettings['mode'] })} className={`${FIELD} block w-full py-2`}>
                <option value="document">Document page order</option><option value="selected">Selected pages in order</option>
              </select></label>
              <NumericField label="Start number" value={numbers.start} min={1} max={1_000_000} onChange={(start) => setNumbers({ ...numbers, start })} />
            </div>
            <BatesFields settings={numbers} onChange={setNumbers} />
            <StyleFields label="Number" value={numbers} onChange={(patch) => setNumbers({ ...numbers, ...patch })} />
            <p className="text-sm text-zinc-500">{numbers.mode === 'document' ? 'The start number belongs to the first document page; skipped pages still count.' : 'The start number belongs to the first selected page; skipped pages do not count.'}
              {!problem && selected.size > 0 && <> First selected page: {numberText(numbers, Math.min(...selected), 0, selected.size, total)}.</>}
            </p>
          </div>}
          {watermarkOn && <div className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <h2 className="font-medium">Text watermark</h2>
            <label className="block space-y-1 text-sm">Watermark text<input aria-label="Watermark text" value={watermark.text} onChange={(e) => setWatermark({ ...watermark, text: e.target.value })} placeholder="DRAFT" className={`${FIELD} block w-full px-3 py-2`} /></label>
            <StyleFields label="Watermark" value={watermark} onChange={(patch) => setWatermark({ ...watermark, ...patch })} />
            <div className="grid items-center gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm">Watermark opacity ({Math.round(watermark.opacity * 100)}%)<input aria-label="Watermark opacity" type="range" min={1} max={100} value={watermark.opacity * 100} onChange={(e) => setWatermark({ ...watermark, opacity: Number(e.target.value) / 100 })} className="block w-full accent-rose-600" /></label>
              <NumericField label="Watermark rotation (degrees)" value={watermark.rotation} min={-180} max={180} onChange={(rotation) => setWatermark({ ...watermark, rotation })} />
            </div>
            <p className="text-sm text-zinc-500">0° is horizontal; negative angles rise from left to right. Long text scales down to fit inside the margins.</p>
          </div>}

          {imageOn && <div className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <h2 className="font-medium">Image watermark</h2>
            <div className="flex flex-wrap items-center gap-3">
              {picture && <img src={picture.url} alt="Watermark image" className="h-14 max-w-32 rounded border border-zinc-200 bg-[repeating-conic-gradient(#e4e4e7_0_25%,#fff_0_50%)] bg-[length:12px_12px] object-contain dark:border-zinc-700" />}
              <div className="min-w-0 flex-1">
                {imageFile ? <p className="truncate text-sm font-medium">{imageFile.name} <span className="font-normal text-zinc-500">· {formatSize(imageFile.size)}</span></p>
                  : <p className="text-sm text-zinc-500">Choose a PNG or JPEG, or drop one here. A PNG with a transparent background works best for logos.</p>}
              </div>
              <button type="button" onClick={() => imageInput.current?.click()} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700">{imageFile ? 'Choose another image' : 'Choose image'}</button>
              <input ref={imageInput} type="file" hidden accept="image/png,image/jpeg,.png,.jpg,.jpeg" aria-label="Watermark image file" onChange={(e) => { chooseImage(pickFiles(e.target.files ?? [], 'image').wanted[0]); e.target.value = '' }} />
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-sm">Image position<select aria-label="Image position" value={image.position} onChange={(e) => setImage({ ...image, position: e.target.value as StampPosition })} className={`${FIELD} block w-full py-2`}>
                {STAMP_POSITIONS.map(([position, text]) => <option key={position} value={position}>{text}</option>)}
              </select></label>
              <NumericField label="Image width (% of page)" value={image.width} min={1} max={100} onChange={(width) => setImage({ ...image, width })} />
              <NumericField label="Image margin (pt)" value={image.margin} min={0} max={144} onChange={(margin) => setImage({ ...image, margin })} />
              <label className="space-y-1 text-sm">Image opacity ({Math.round(image.opacity * 100)}%)<input aria-label="Image opacity" type="range" min={1} max={100} value={image.opacity * 100} onChange={(e) => setImage({ ...image, opacity: Number(e.target.value) / 100 })} className="block w-full accent-rose-600" /></label>
              <NumericField label="Image rotation (degrees)" value={image.rotation} min={-180} max={180} onChange={(rotation) => setImage({ ...image, rotation })} />
            </div>
            <p className="text-sm text-zinc-500">The height follows the picture’s proportions, and large images shrink to fit inside the margins. The picture is stored once in the PDF however many pages show it.</p>
          </div>}

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="stamp-pages" className="text-sm font-medium">Pages to mark</label>
              <div className="flex gap-3 text-sm">
                <button type="button" onClick={() => setSpec(total === 1 ? '1' : `1-${total}`)} className="text-rose-600 hover:underline dark:text-rose-400">Select all</button>
                <button type="button" onClick={() => setSpec('')} className="text-zinc-500 hover:underline">Clear selection</button>
              </div>
            </div>
            <input id="stamp-pages" value={spec} onChange={(e) => setSpec(e.target.value)} placeholder="e.g. 2-5, 8-" autoComplete="off" spellCheck={false} aria-invalid={selection.invalid.length > 0} aria-describedby="stamp-pages-hint" className={`${FIELD} mt-1 w-full px-3 py-2 font-mono`} />
            <p id="stamp-pages-hint" className="mt-1 text-sm text-zinc-500">Type ranges or click thumbnails. The enabled features apply to these pages, once each in document order.</p>
          </div>
          <p className="text-sm text-zinc-500">{selected.size} of {total} pages selected</p>
          <ol className="grid max-h-64 grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-3 overflow-y-auto p-1">
            {Array.from({ length: total }, (_, i) => i + 1).map((number) => <li key={number}>
              <button type="button" aria-label={`Page ${number}`} aria-pressed={selected.has(number)} onClick={() => toggle(number)} className={`relative flex w-full flex-col items-center gap-1.5 rounded-lg p-2 focus-visible:outline-2 focus-visible:outline-rose-600 ${selected.has(number) ? 'bg-rose-50 ring-2 ring-rose-500 dark:bg-rose-950/30' : 'hover:bg-zinc-100 dark:hover:bg-zinc-900'}`}>
                <PageThumbnail doc={doc} pageNumber={number} width={96} /><span className="text-xs text-zinc-500">{number}</span>
                {selected.has(number) && <span className="absolute top-1 right-1 rounded-full bg-rose-600 p-0.5 text-white"><CheckIcon className="size-3.5" /></span>}
              </button>
            </li>)}
          </ol>
        </fieldset>

        {problem && <ErrorMessage>{problem}</ErrorMessage>}
        <Button onClick={preview} disabled={busy || !!problem}>{busy ? 'Building preview…' : hasPreview ? 'Update preview' : 'Preview changes'}</Button>
        {busy && <button type="button" onClick={cancelPreview} className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700">Cancel preview</button>}
        <p className="text-sm text-zinc-500">{result.value ? 'This is the exact PDF that Download PDF will save.' : hasPreview ? 'Settings changed. Update the preview before downloading.' : 'Preview your changes before downloading. Text stays selectable and original page content is preserved.'}</p>
      </>}
      {error && <ErrorMessage>{error}</ErrorMessage>}

      {doc && <section aria-label="PDF preview" className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-100 p-3 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium">{result.value ? 'Preview with changes' : 'Original page'}</h2>
          <div className="flex items-center gap-2 text-sm">
            <button type="button" aria-label="Previous preview page" disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded border border-zinc-300 px-2 py-1 disabled:opacity-40 dark:border-zinc-700">Previous</button>
            <select aria-label="Preview page" value={page} onChange={(e) => setPage(Number(e.target.value))} className={FIELD}>{Array.from({ length: total }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1} / {total}</option>)}</select>
            <button type="button" aria-label="Next preview page" disabled={page >= total} onClick={() => setPage(page + 1)} className="rounded border border-zinc-300 px-2 py-1 disabled:opacity-40 dark:border-zinc-700">Next</button>
          </div>
        </div>
        <p className="text-xs text-zinc-500">{selected.has(page) ? 'Selected for marking' : 'Not selected; this page stays unchanged'}</p>
        <DocumentPreview doc={result.value?.doc ?? doc} page={page} onReady={onReady} />
      </section>}
      {result.value && rendered === result.value.doc && <ResultCard file={result.value.file} from="stamps" onDismiss={dismissPreview} downloadLabel="Download PDF">
        {selected.size} {selected.size === 1 ? 'page' : 'pages'} marked · {featureList([numbersOn && 'page numbers', watermarkOn && 'text watermark', imageOn && 'image watermark'])}
      </ResultCard>}
    </div>
  )
}

/** "Page numbers", "Page numbers and image watermark", "Page numbers, text watermark and image watermark". */
function featureList(names: (string | false)[]) {
  const on = names.filter((name): name is string => !!name)
  const text = on.length > 1 ? `${on.slice(0, -1).join(', ')} and ${on[on.length - 1]}` : on[0] ?? ''
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function imageFileProblem(file: File | null): string | null {
  if (!file) return 'Choose an image for the image watermark.'
  if (file.size > MAX_WATERMARK_IMAGE_BYTES) return 'Choose a watermark image of 20 MB or less.'
  return null
}

function FeatureToggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${checked ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/30' : 'border-zinc-200 dark:border-zinc-800'}`}>
    <input type="checkbox" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 accent-rose-600" />
    <span><span className="block font-medium">{label}</span><span className="text-sm text-zinc-500">{hint}</span></span>
  </label>
}

function NumericField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return <label className="block space-y-1 text-sm">{label}<input aria-label={label} type="number" min={min} max={max} step={1} value={Number.isNaN(value) ? '' : value} onChange={(e) => onChange(e.target.valueAsNumber)} className={`${FIELD} block w-full px-2 py-2`} /></label>
}

function StyleFields({ label, value, onChange }: { label: 'Number' | 'Watermark'; value: StampStyle; onChange: (patch: Partial<StampStyle>) => void }) {
  const positions = label === 'Number' ? STAMP_POSITIONS.filter(([position]) => position.startsWith('top-') || position.startsWith('bottom-')) : STAMP_POSITIONS
  return <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
    <label className="space-y-1 text-sm">{label} position<select aria-label={`${label} position`} value={value.position} onChange={(e) => onChange({ position: e.target.value as StampStyle['position'] })} className={`${FIELD} block w-full py-2`}>
      {positions.map(([position, text]) => <option key={position} value={position}>{text}</option>)}
    </select></label>
    <label className="space-y-1 text-sm">{label} font<select aria-label={`${label} font`} value={value.family} onChange={(e) => onChange({ family: e.target.value as StampStyle['family'] })} className={`${FIELD} block w-full py-2`}>
      <option value="sans">Sans</option><option value="serif">Serif</option><option value="mono">Mono</option>
    </select></label>
    <NumericField label={`${label} size (pt)`} value={value.size} min={6} max={label === 'Number' ? 72 : 200} onChange={(size) => onChange({ size })} />
    <NumericField label={`${label} margin (pt)`} value={value.margin} min={0} max={144} onChange={(margin) => onChange({ margin })} />
    <label className="space-y-1 text-sm">{label} color<input aria-label={`${label} color`} type="color" value={value.color} onChange={(e) => onChange({ color: e.target.value })} className={`${FIELD} block h-10 w-full`} /></label>
  </div>
}
