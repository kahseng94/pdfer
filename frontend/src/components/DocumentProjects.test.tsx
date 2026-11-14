// @vitest-environment happy-dom
/// <reference types="node" />
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer'
import { IDBFactory } from 'fake-indexeddb'
import { act, useLayoutEffect, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HandoffContext, type Delivery } from '../lib/handoff'
import { METADATA_FIELDS, METADATA_READ_ONLY } from '../lib/metadata'
import { listProjects, readProject, saveProject } from '../lib/projects'
import { ProjectContext, useProjectManager } from '../lib/useProject'
import type { FieldEditor } from './FormBuilderPage'
import { BookmarksTool } from './BookmarksTool'
import { FormBuilderTool } from './FormBuilderTool'
import { FormsTool } from './FormsTool'
import { MetadataTool } from './MetadataTool'
import { RedactTool } from './RedactTool'
import { StampTool } from './StampTool'
import { ProjectsPanel } from './ProjectsPanel'

const mocks = vi.hoisted(() => ({ load: vi.fn(), forms: vi.fn(), bookmarks: vi.fn(), metadata: vi.fn(), output: vi.fn() }))
vi.mock('../lib/pdf', () => ({ closePdf: vi.fn(), formatSize: () => '1 KB' }))
vi.mock('../lib/usePdfLoader', () => ({ usePdfLoader: () => ({ load: mocks.load, cancel: vi.fn() }) }))
vi.mock('../lib/api', async (original) => ({ ...await original<typeof import('../lib/api')>(),
  readForms: mocks.forms, readBookmarks: mocks.bookmarks, readMetadata: mocks.metadata,
  fillForms: mocks.output, createFormFields: mocks.output, writeBookmarks: mocks.output, writeMetadata: mocks.output, stampPdf: mocks.output,
}))
vi.mock('../lib/redactions', async (original) => ({ ...await original<typeof import('../lib/redactions')>(), renderRedactedPdf: mocks.output }))
vi.mock('./Dropzone', () => ({ Dropzone: ({ onFiles }: { onFiles: (files: File[]) => void }) => <button onClick={() => onFiles([new File(['original'], 'source.pdf', { type: 'application/pdf' })])}>Choose fixture</button> }))
vi.mock('./PdfToolPreview', () => ({ PdfToolPreview: () => <p>Output preview</p>, PdfPages: () => null }))
vi.mock('./DocumentPreview', () => ({ DocumentPreview: () => null }))
vi.mock('./PageThumbnail', () => ({ PageThumbnail: () => null }))
vi.mock('./FormFillPage', () => ({ FormFillPage: () => null }))
vi.mock('./RedactionPage', () => ({ RedactionPage: () => null }))
vi.mock('./FormBuilderPage', () => ({ FormBuilderPage: ({ editor }: { editor: FieldEditor }) => <button onClick={() => editor.create({ x: 20, y: 40, width: 160, height: 22 })}>Draw field</button> }))

const components = { forms: FormsTool, 'form-builder': FormBuilderTool, redact: RedactTool, bookmarks: BookmarksTool, metadata: MetadataTool, stamps: StampTool }
type Tool = keyof typeof components
let root: Root, container: HTMLDivElement, manager: ReturnType<typeof useProjectManager>
function Harness({ component: Component, delivery = null }: { component: ComponentType; delivery?: Delivery | null }) {
  const projects = useProjectManager(() => {})
  useLayoutEffect(() => { manager = projects })
  return <ProjectContext value={projects}><HandoffContext value={{ delivery, send: vi.fn() }}><ProjectsPanel /><Component /></HandoffContext></ProjectContext>
}
const button = (label: string) => {
  const found = [...container.querySelectorAll('button')].find((node) => node.textContent === label || node.getAttribute('aria-label') === label)
  if (!found) throw new Error(`Missing button: ${label}`)
  return found
}
async function click(label: string) { await act(async () => button(label).click()) }
async function input(selector: string, value: string) {
  const element = container.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!
  expect(element).not.toBeNull()
  await act(async () => {
    const prototype = element.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}
async function render(tool: Tool, delivery: Delivery | null = null) { await act(async () => root.render(<Harness component={components[tool]} delivery={delivery} />)) }
async function mount(tool: Tool) {
  await render(tool)
  await act(async () => { await vi.advanceTimersByTimeAsync(0); await manager.refresh() })
}
async function settleSave() {
  await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
  await vi.waitFor(async () => {
    await act(async () => { await new Promise<void>((resolve) => setImmediate(resolve)) })
    expect(container.textContent).toContain('All changes saved locally')
  })
}
async function edit(tool: Tool, second = false) {
  switch (tool) {
    case 'forms': await input('#form-field-0', second ? 'Second answer' : 'Saved answer'); break
    case 'form-builder': await click('Draw field'); if (!second) await click('Delete existing field Name'); break
    case 'redact': await click('Add area with controls'); break
    case 'bookmarks': await click('Add bookmark for page 1'); break
    case 'metadata': await input('[aria-label="Title action"]', second ? 'edit' : 'clear'); break
    case 'stamps': await input('[aria-label="Start number"]', second ? '8' : '4'); break
  }
}
const preview: Record<Tool, string> = { forms: 'Preview filled PDF', 'form-builder': 'Preview fillable PDF', redact: 'Build permanently redacted PDF', bookmarks: 'Preview PDF with bookmarks', metadata: 'Preview metadata changes', stamps: 'Preview changes' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('Blob', NodeBlob); vi.stubGlobal('File', NodeFile)
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('confirm', vi.fn(() => true))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  mocks.load.mockImplementation(async () => ({ numPages: 2, getPage: async () => ({ getViewport: () => ({ width: 612, height: 792 }) }) }))
  mocks.forms.mockResolvedValue({ pages: 2, signed: false, xfa: false, fields: [
    { id: 'field-0', name: 'Name', label: 'Name', pages: [1], required: false, readOnly: false, type: 'text', value: '', options: [], reason: null, boxes: [] },
  ] })
  mocks.bookmarks.mockResolvedValue({ pages: 2, bookmarks: [{ id: 'original', sourceId: 'original', page: 1, title: 'Original', level: 0 }] })
  mocks.metadata.mockResolvedValue({ canEdit: true, hasXmp: true, hasDocumentInfo: true, warnings: [], fields: Object.fromEntries([...METADATA_FIELDS, ...METADATA_READ_ONLY].map(({ id }) => [id, { value: 'Original', xmp: 'Original', documentInfo: 'Original', xmpReadable: true, documentInfoReadable: true, conflict: false }])) })
  mocks.output.mockImplementation(async () => new File(['output'], 'output.pdf', { type: 'application/pdf' }))
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

for (const tool of Object.keys(components) as Tool[]) {
  it(`${tool}: autosaves edits, resumes after remount, rebuilds output and updates the same project`, async () => {
    await mount(tool); await click('Choose fixture')
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(await listProjects()).toHaveLength(0)
    await edit(tool); await settleSave()
    const [summary] = await listProjects()
    const first = await readProject(summary.id)
    expect(summary.tool).toBe(tool)
    expect(first.content.file.blob.size).toBe(8)
    await act(async () => root.unmount()); root = createRoot(container)
    await mount(tool)
    await act(async () => { await manager.resume(summary.id) })
    expect(container.textContent).toContain('All changes saved locally')
    expect(container.textContent).not.toContain('Output preview')
    expect(mocks.output).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect((await readProject(summary.id)).summary.revision).toBe(1)
    await click(preview[tool])
    expect(mocks.output).toHaveBeenCalledOnce()
    const args = mocks.output.mock.calls[0]
    switch (tool) {
      case 'forms': expect(args[1]).toEqual({ 'field-0': 'Saved answer' }); break
      case 'form-builder': expect(args[1]).toHaveLength(1); expect(args[3]).toEqual(['field-0']); break
      case 'redact': expect(args[2]).toEqual(first.content.state && 'areas' in first.content.state ? first.content.state.areas : []); break
      case 'bookmarks': expect(args[1]).toHaveLength(2); expect(args[1][0].sourceId).toBe('original'); break
      case 'metadata': expect(args[1]).toEqual({ title: null }); break
      case 'stamps': expect(args[1].numbers.start).toBe(4); break
    }
    await edit(tool, true); await settleSave()
    expect(await listProjects()).toHaveLength(1)
    expect((await readProject(summary.id)).summary.revision).toBe(2)
  })

  it(`${tool}: protects pending edits when choosing another file or receiving a handoff`, async () => {
    await mount(tool); await click('Choose fixture'); await edit(tool)
    vi.mocked(window.confirm).mockReturnValue(false)
    await click('Choose another file')
    expect(container.textContent).toContain('source.pdf')
    const replacement = new File(['replacement'], 'replacement.pdf', { type: 'application/pdf' })
    await render(tool, { to: tool, file: replacement, id: 1 })
    expect(window.confirm).toHaveBeenCalledTimes(2)
    expect(mocks.load).toHaveBeenCalledTimes(1)
    await settleSave()
    await render(tool, { to: tool, file: replacement, id: 2 })
    expect(mocks.load).toHaveBeenCalledTimes(2)
    expect(container.textContent).toContain('replacement.pdf')
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(await listProjects()).toHaveLength(1)
  })
}

it('rejects an out-of-range restored draft without replacing it with an empty autosave', async () => {
  const summary = await saveProject({ tool: 'redact', file: new File(['source'], 'source.pdf'), state: { areas: [], dpi: 300, page: 3 } }, 'Invalid page')
  await mount('redact')
  await act(async () => { await manager.resume(summary.id) })
  expect(container.textContent).toContain('damaged')
  await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
  expect((await readProject(summary.id)).summary.revision).toBe(1)
  expect(container.querySelector('[aria-label="Save project"]')).toBeNull()
})
