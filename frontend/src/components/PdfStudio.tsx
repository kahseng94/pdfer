import { useCallback, useMemo, useRef, useState } from 'react'
import { saveFile } from '../lib/api'
import { pickFiles } from '../lib/files'
import { HandoffContext } from '../lib/handoff'
import { PdfWorkspaceContext } from '../lib/pdfWorkspace'
import { useWindowDrop } from '../lib/windowDrop'
import { Dropzone } from './Dropzone'
import { EditTool } from './EditTool'
import { FormsTool } from './FormsTool'
import { OrganizeTool } from './OrganizeTool'
import { PdfRegionTool } from './PdfRegionTool'
import { RedactTool } from './RedactTool'
import { SignatureTool } from './SignatureTool'
import { StampTool } from './StampTool'
import { DropOverlay, FIELD } from './ui'

const MODES = {
  edit: { label: 'Text, images & drawing', to: 'edit', Panel: EditTool },
  markup: { label: 'Underline & comments', to: 'edit', Panel: PdfRegionTool },
  organize: { label: 'Organize pages', to: 'organize', Panel: OrganizeTool },
  forms: { label: 'Fill form fields', to: 'forms', Panel: FormsTool },
  signatures: { label: 'Sign', to: 'signatures', Panel: SignatureTool },
  stamps: { label: 'Watermark & number', to: 'stamps', Panel: StampTool },
  redact: { label: 'Permanent redaction', to: 'redact', Panel: RedactTool },
} as const
type Mode = keyof typeof MODES
type Revision = { file: File; number: number }

function ModePanel({ mode, revision, visible, apply, replace, register }: {
  mode: Mode; revision: Revision; visible: boolean; apply: (file: File) => void; replace: (file: File) => void
  register: (mode: Mode, file: File, available: boolean) => void
}) {
  const { Panel, to } = MODES[mode]
  const handoff = useMemo(() => ({ delivery: { file: revision.file, id: revision.number, to }, send: () => {} }), [revision, to])
  const workspace = useMemo(() => ({ apply, replace, result: (file: File, available: boolean) => register(mode, file, available) }), [apply, replace, register, mode])
  return <div hidden={!visible}><HandoffContext.Provider value={handoff}><PdfWorkspaceContext.Provider value={workspace}>
    <Panel active={visible} />
  </PdfWorkspaceContext.Provider></HandoffContext.Provider></div>
}

export function PdfStudio({ active, initialMode = 'edit' }: { active: boolean; initialMode?: Mode }) {
  const [revision, setRevision] = useState<Revision | null>(null)
  const [history, setHistory] = useState<Revision[]>([])
  const [mode, setMode] = useState<Mode>(initialMode)
  const [visited, setVisited] = useState<Mode[]>([initialMode])
  const [candidates, setCandidates] = useState<Partial<Record<Mode, File>>>({})
  const serial = useRef(0)
  const choose = useRef<HTMLInputElement>(null)
  const register = useCallback((key: Mode, file: File, available: boolean) => setCandidates((previous) => {
    if (available) return previous[key] === file ? previous : { ...previous, [key]: file }
    if (previous[key] !== file) return previous
    const next = { ...previous }; delete next[key]; return next
  }), [])
  const replace = useCallback((file: File) => {
    setHistory([]); setCandidates({}); setVisited([mode]); setRevision({ file, number: ++serial.current })
  }, [mode])
  function take(files: File[]) { const [file] = pickFiles(files, 'pdf').wanted; if (file) replace(file) }
  const dragging = useWindowDrop(take, active)
  const apply = useCallback((file: File) => {
    if (!revision || file === revision.file) return
    setHistory((previous) => [...previous, revision].slice(-10))
    setCandidates({}); setVisited([mode]); setRevision({ file, number: ++serial.current })
  }, [revision, mode])
  function changeMode(next: Mode) {
    const staged = candidates[mode]
    if (staged && revision) {
      apply(staged)
      setVisited([next])
    } else if (!visited.includes(next)) setVisited([...visited, next])
    setMode(next)
  }
  function undo() {
    const previous = history.at(-1)
    if (!previous) return
    setHistory(history.slice(0, -1)); setVisited([mode]); setCandidates({})
    setRevision({ file: previous.file, number: ++serial.current })
  }
  const overlay = dragging && <DropOverlay label="Open PDF in this workspace" />
  if (!revision) return <>{overlay}<Dropzone title="Open a PDF in the workspace" onFiles={take} /></>
  return <section className="space-y-4">{overlay}
    <div className="space-y-3 rounded-lg border border-zinc-300 p-4 dark:border-zinc-700">
      <div className="flex flex-wrap items-center justify-between gap-3"><strong className="break-all">{revision.file.name}</strong>
        <div className="flex flex-wrap gap-3 text-sm"><button type="button" className="text-rose-600" onClick={() => choose.current?.click()}>Open another PDF</button>
          <input type="file" ref={choose} accept=".pdf,application/pdf" className="hidden" onChange={(e) => { take([...(e.target.files ?? [])]); e.target.value = '' }} />
          <button type="button" className="text-rose-600 disabled:text-zinc-400" disabled={!history.length} onClick={undo}>Undo applied change</button>
          <button type="button" className="text-rose-600" onClick={() => saveFile(candidates[mode] ?? revision.file)}>Download current PDF</button>
        </div></div>
      <label className="text-sm">Editing mode <select aria-label="Editing mode" className={FIELD} value={mode} onChange={(e) => changeMode(e.target.value as Mode)}>{(Object.keys(MODES) as Mode[]).map((id) => <option key={id} value={id}>{MODES[id].label}</option>)}</select></label>
      <p className="text-xs text-zinc-500">Build or preview your changes in each mode. Switching modes carries its finished PDF forward. You can undo the last ten applied changes.</p>
    </div>
    {visited.map((id) => <ModePanel key={`${revision.number}:${id}`} mode={id} revision={revision} visible={active && mode === id} apply={apply} replace={replace} register={register} />)}
  </section>
}
