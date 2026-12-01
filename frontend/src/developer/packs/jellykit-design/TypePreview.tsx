import { useEffect, useState, type CSSProperties } from 'react'
import { ErrorMessage, FIELD } from '../../../components/ui'

const builtins: Record<string, string> = {
  'System sans': 'system-ui, sans-serif',
  'Classical serif': 'Georgia, serif',
  'Humanist sans': 'Verdana, sans-serif',
  'Editorial serif': '"Times New Roman", serif',
  'Neutral sans': 'Arial, sans-serif',
  Monospace: 'ui-monospace, monospace',
}
const specimen = 'The five boxing wizards jump quickly.'
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ\nabcdefghijklmnopqrstuvwxyz\n0123456789 !?&@'
function useLocalFont(file: File | null) {
  const [status, setStatus] = useState<{ file: File; family?: string; error?: string } | null>(null)
  useEffect(() => {
    if (!file) return
    let stale = false,
      face: FontFace | undefined
    const source = file
    async function load() {
      if (source.size > 32 * 1024 * 1024) throw new Error('Choose a font of 32 MiB or smaller.')
      const family = 'pdfer-font-' + crypto.randomUUID()
      const data = await source.arrayBuffer()
      if (stale) return
      face = new FontFace(family, data)
      await face.load()
      if (stale) return
      document.fonts.add(face)
      setStatus({ file: source, family })
    }
    void load().catch((err: Error) => {
      if (!stale) setStatus({ file: source, error: 'Could not load this font. ' + err.message })
    })
    return () => {
      stale = true
      if (face) document.fonts.delete(face)
    }
  }, [file])
  return status?.file === file ? status : null
}
function FontChoice({
  label,
  file,
  onFile,
  builtin,
  onBuiltin,
}: {
  label: string
  file: File | null
  onFile: (f: File | null) => void
  builtin: string
  onBuiltin: (s: string) => void
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label} typeface</legend>
      <select
        aria-label={label + ' typeface'}
        className={FIELD + ' block w-full'}
        value={builtin}
        onChange={(e) => {
          onBuiltin(e.target.value)
          onFile(null)
        }}
      >
        {Object.keys(builtins).map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      <label className="block text-sm">
        Local font
        <input
          type="file"
          aria-label={label + ' local font'}
          accept=".otf,.ttf,.woff,.woff2,font/*"
          className={FIELD + ' block w-full'}
          onChange={(e) => onFile(e.target.files?.[0] ?? null)}
        />
      </label>
      {file && (
        <button type="button" className="text-sm" onClick={() => onFile(null)}>
          Use system typeface
        </button>
      )}
    </fieldset>
  )
}
export function FontPairing() {
  const [head, setHead] = useState('Classical serif'),
    [body, setBody] = useState('System sans')
  const [headFile, setHeadFile] = useState<File | null>(null),
    [bodyFile, setBodyFile] = useState<File | null>(null)
  const [title, setTitle] = useState('The field notebook'),
    [copy, setCopy] = useState(
      'On the first morning of the survey, the team walked the shoreline and recorded the changing light.',
    )
  const [headSize, setHeadSize] = useState(38),
    [bodySize, setBodySize] = useState(18)
  const heading = useLocalFont(headFile),
    paragraph = useLocalFont(bodyFile)
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <FontChoice label="Heading" file={headFile} onFile={setHeadFile} builtin={head} onBuiltin={setHead} />
        <FontChoice label="Body" file={bodyFile} onFile={setBodyFile} builtin={body} onBuiltin={setBody} />
      </div>
      {(heading?.error || paragraph?.error) && (
        <ErrorMessage>{heading?.error || paragraph?.error}</ErrorMessage>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          Heading size · {headSize} px
          <input
            type="range"
            aria-label="Heading size"
            min={16}
            max={96}
            value={headSize}
            onChange={(e) => setHeadSize(Number(e.target.value))}
            className="block w-full"
          />
        </label>
        <label>
          Body size · {bodySize} px
          <input
            type="range"
            aria-label="Body size"
            min={10}
            max={48}
            value={bodySize}
            onChange={(e) => setBodySize(Number(e.target.value))}
            className="block w-full"
          />
        </label>
      </div>
      <label className="block">
        Heading text
        <input
          className={FIELD + ' block w-full'}
          aria-label="Heading text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="block">
        Body text
        <textarea
          className={FIELD + ' block w-full'}
          aria-label="Body text"
          value={copy}
          onChange={(e) => setCopy(e.target.value)}
        />
      </label>
      <article aria-label="Font pairing preview" className="space-y-3 break-words rounded-lg border p-5">
        <h3 style={{ fontFamily: heading?.family || builtins[head], fontSize: headSize, lineHeight: 1.15 }}>
          {title}
        </h3>
        <p style={{ fontFamily: paragraph?.family || builtins[body], fontSize: bodySize, lineHeight: 1.5 }}>
          {copy}
        </p>
      </article>
    </div>
  )
}
export function FontPreview() {
  const [file, setFile] = useState<File | null>(null),
    [sample, setSample] = useState(specimen)
  const [size, setSize] = useState(40),
    [weight, setWeight] = useState(400),
    [tracking, setTracking] = useState(0)
  const face = useLocalFont(file)
  const style: CSSProperties = { fontFamily: face?.family, fontWeight: weight, letterSpacing: tracking }
  return (
    <div className="space-y-4">
      <label className="block">
        Local font file
        <input
          type="file"
          aria-label="Local font file"
          accept=".ttf,.otf,.woff,.woff2,font/*"
          className={FIELD + ' block w-full'}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </label>
      {face?.error && <ErrorMessage>{face.error}</ErrorMessage>}
      {file && !face && <p role="status">Loading font…</p>}
      {face?.family && (
        <>
          <p className="text-sm">
            {file?.name} · {Math.ceil((file?.size ?? 0) / 1024)} KiB
          </p>
          <label className="block">
            Specimen text
            <textarea
              aria-label="Specimen text"
              className={FIELD + ' block w-full'}
              value={sample}
              onChange={(e) => setSample(e.target.value)}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              Size · {size} px
              <input
                type="range"
                min={10}
                max={120}
                aria-label="Specimen size"
                value={size}
                onChange={(e) => setSize(Number(e.target.value))}
                className="block w-full"
              />
            </label>
            <label>
              Weight · {weight}
              <input
                type="range"
                min={100}
                max={900}
                step={100}
                aria-label="Specimen weight"
                value={weight}
                onChange={(e) => setWeight(Number(e.target.value))}
                className="block w-full"
              />
            </label>
            <label>
              Spacing · {tracking} px
              <input
                type="range"
                min={-2}
                max={12}
                step={0.5}
                aria-label="Specimen spacing"
                value={tracking}
                onChange={(e) => setTracking(Number(e.target.value))}
                className="block w-full"
              />
            </label>
          </div>
          <section aria-label="Font specimen" className="space-y-5 overflow-hidden rounded-lg border p-4">
            <p
              className="break-words whitespace-pre-wrap"
              style={{ ...style, fontSize: size, lineHeight: 1.3 }}
            >
              {sample}
            </p>
            <p className="break-all whitespace-pre-wrap" style={{ ...style, fontSize: Math.min(size, 28) }}>
              {alphabet}
            </p>
          </section>
        </>
      )}
    </div>
  )
}
