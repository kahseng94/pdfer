import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_STYLE, type Element } from './edits'
import { DEFAULT_ORGANIZE } from './organize'
import { pdfPassword, rememberPdfPassword } from './passwords'
import { checkProjectPages, checkSourcePages, deleteProject, listProjects, projectError, projectFingerprint, readProject, restoreProject, saveProject, serializeProject, validateProject, type ProjectContent, type ProjectDraft } from './projects'
import { DEFAULT_IMAGE_WATERMARK } from './stamps'

function file(name = 'source.pdf', bytes = 'original PDF bytes') { return new File([bytes], name, { type: 'application/pdf', lastModified: 42 }) }
const text: Element = { id: 'text', type: 'text', page: 2, x: 30, y: 44, text: 'Unfinished\n你好', size: 18, color: '#123456', family: 'serif', bold: true, italic: false }
function edit(): ProjectDraft<'edit'> { return { tool: 'edit', file: file(), state: { elements: [text], style: DEFAULT_STYLE, zoom: 1.25 } } }

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('project snapshots', () => {
  it('round trips every edit kind, image bytes and source metadata without URLs or passwords', async () => {
    const draft = edit()
    const picture = new File(['image bytes'], 'stamp.png', { type: 'image/png', lastModified: 17 })
    const box = { page: 1, x: 25, y: 35, width: 75, height: 20 }
    draft.state.elements.push(
      { id: 'image', type: 'image', ...box, file: picture, url: 'blob:expired' },
      { id: 'highlight', type: 'highlight', ...box, color: '#ff0000' },
      { id: 'rect', type: 'rect', ...box, stroke: '#000000', strokeWidth: 2, fill: null },
      { id: 'ellipse', type: 'ellipse', ...box, stroke: '#000000', strokeWidth: 1, fill: '#ffffff' },
      { id: 'line', type: 'line', page: 2, x1: 1, y1: 2, x2: 3, y2: 4, stroke: '#000000', strokeWidth: 2 },
      { id: 'draw', type: 'draw', page: 2, points: [[1, 2], [3, 4]], stroke: '#000000', strokeWidth: 2 },
      { id: 'region', type: 'region', ...box, sourcePage: 2, source: { x: 10, y: 20, width: 150, height: 40 } },
      { id: 'deleted-region', type: 'region', ...box, sourcePage: 1, deleted: true, source: { x: 30, y: 50, width: 50, height: 20 } },
      { id: 'copied-region', type: 'region', ...box, sourcePage: 2, copy: true, source: { x: 10, y: 20, width: 150, height: 40 } },
      { id: 'rotated-region', type: 'region', ...box, sourcePage: 2, copy: true, rotation: 270, source: { x: 10, y: 20, width: 150, height: 40 } },
    )
    rememberPdfPassword(draft.file, 'never-persist-this')
    const stored = structuredClone(serializeProject(draft))
    expect(JSON.stringify(stored)).not.toContain('blob:expired')
    expect(JSON.stringify(stored)).not.toContain('never-persist-this')
    const restored = restoreProject(stored)
    expect(restored.draft.file).not.toBe(draft.file)
    expect(restored.draft.file.name).toBe('source.pdf')
    expect(restored.draft.file.lastModified).toBe(42)
    expect(await restored.draft.file.text()).toBe('original PDF bytes')
    expect(pdfPassword(restored.draft.file)).toBe('')
    expect(projectFingerprint(restored.draft.state)).toBe(projectFingerprint(draft.state))
    if (restored.draft.tool !== 'edit') throw new Error('Wrong tool')
    const image = restored.draft.state.elements[1]
    if (image.type !== 'image') throw new Error('Missing image')
    expect(image.url).not.toBe('blob:expired')
    expect(await image.file.text()).toBe('image bytes')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    restored.dispose(); restored.dispose()
    expect(revoke).toHaveBeenCalledExactlyOnceWith(image.url)
  })

  it('keeps signature copies independent of the library, sharing one stored image and fresh URL', async () => {
    const picture = new File(['signature pixels'], 'signature.png', { type: 'image/png' })
    const placement = { id: 'first', type: 'image' as const, page: 1, x: 10, y: 20, width: 180, height: 60, file: picture, url: 'blob:old', signatureId: 'deleted-library-entry', label: 'My signature', aspect: 3 }
    const draft: ProjectDraft<'signatures'> = { tool: 'signatures', file: file(), state: { elements: [placement, { ...placement, id: 'second', page: 3, x: 66, y: 77 }], page: 3, assetId: placement.signatureId } }
    const content = structuredClone(serializeProject(draft))
    expect(content.images).toHaveLength(1)
    const restored = restoreProject(content)
    if (restored.draft.tool !== 'signatures') throw new Error('Wrong tool')
    const [first, second] = restored.draft.state.elements
    expect(first.file).toBe(second.file)
    expect(first.url).toBe(second.url)
    expect(await second.file.text()).toBe('signature pixels')
    expect(projectFingerprint(restored.draft.state)).toBe(projectFingerprint(draft.state))
    restored.dispose()
  })

  it('preserves page ordering, independent duplicate selections, crop/resize and unfinished fields', () => {
    const draft: ProjectDraft<'organize'> = { tool: 'organize', file: file(), state: {
      items: [{ id: 'a', page: 3, rotation: 270 }, { id: 'b', page: 1, rotation: 90 }, { id: 'copy', page: 1, rotation: 180 }],
      selected: ['a', 'copy'], referenceId: 'copy', settings: { ...DEFAULT_ORGANIZE, cropEnabled: true, resizeEnabled: true, paper: 'custom', width: NaN, height: 350, crop: { top: 10, bottom: 25, left: 12, right: 8 } },
    } }
    const restored = restoreProject(structuredClone(serializeProject(draft)))
    expect(restored.draft.state).toEqual(draft.state)
    expect(() => checkProjectPages(restored.draft.state, 2)).toThrow('damaged')
    expect(() => checkProjectPages(restored.draft.state, 3)).not.toThrow()
  })

  it('rejects damaged records and future formats before creating URLs', () => {
    const create = vi.spyOn(URL, 'createObjectURL')
    const content = serializeProject(edit())
    for (const damaged of [null, { ...content, version: 2 }, { ...content, file: {} }, { ...content, state: { elements: [null] } }, { ...content, tool: 'missing' }]) {
      expect(() => validateProject(damaged)).toThrow('damaged')
    }
    if (content.tool !== 'edit') throw new Error('Wrong tool')
    content.state.elements = [{ id: 'bad', type: 'image', page: 1, x: 1, y: 1, width: 10, height: 10, image: 42 }]
    expect(() => restoreProject(content)).toThrow('damaged')
    expect(create).not.toHaveBeenCalled()
  })

  it('rejects malformed region geometry before restoring a project', () => {
    const content = serializeProject(edit())
    if (content.tool !== 'edit') throw new Error('Wrong tool')
    const region = { id: 'region', type: 'region' as const, page: 1, x: 0, y: 0, width: 10, height: 20, source: { x: 0, y: 0, width: 10, height: 20 } }
    for (const patch of [{ source: null }, { source: { ...region.source, width: NaN } }, { width: 0 }, { x: -5 }, { sourcePage: 0 }, { sourcePage: 1.5 }, { sourcePage: '2' }, { deleted: 'true' }, { deleted: 1 }, { deleted: null }, { copy: 'true' }, { copy: null }, { copy: true, deleted: true }, { rotation: 45 }, { rotation: -90 }, { rotation: '90' }, { rotation: false }, { rotation: null }]) {
      expect(() => validateProject({ ...content, state: { ...content.state, elements: [{ ...region, ...patch }] } })).toThrow('damaged')
    }
  })

  it('upgrades older same-page regions and checks both page references', () => {
    const content = serializeProject(edit())
    if (content.tool !== 'edit') throw new Error('Wrong tool')
    const legacy = { id: 'region', type: 'region', page: 2, x: 0, y: 0, width: 10, height: 20, source: { x: 10, y: 20, width: 10, height: 20 } }
    // Deliberately construct the format saved before sourcePage was introduced.
    const stored = { ...content, state: { ...content.state, elements: [legacy] } }
    validateProject(stored)
    const restored = restoreProject(stored)
    if (restored.draft.tool !== 'edit') throw new Error('Wrong tool')
    expect(restored.draft.state.elements[0]).toMatchObject({ page: 2, sourcePage: 2, source: legacy.source })
    const region = restored.draft.state.elements[0]
    const state = restored.draft.state
    expect(() => checkProjectPages({ ...state, elements: [{ ...region, page: 1 }] }, 1)).toThrow('damaged')
    expect(() => checkProjectPages(restored.draft.state, 2)).not.toThrow()
    restored.dispose()
  })
})

describe('local project storage', () => {
  it('creates, lists, resumes, renames, updates, copies and deletes projects across connections', async () => {
    const draft = edit()
    const first = await saveProject(draft, '  Contract draft  ')
    expect(first.name).toBe('Contract draft')
    expect(await listProjects()).toEqual([first])
    const read = await readProject(first.id)
    expect(await read.content.file.blob.text()).toBe('original PDF bytes')
    draft.state.elements = []
    const updated = await saveProject(draft, 'Ready for review', first)
    expect(updated.id).toBe(first.id)
    expect(updated.revision).toBe(2)
    expect(updated.createdAt).toBe(first.createdAt)
    expect((await readProject(first.id)).content.state).toEqual(draft.state)
    const copy = await saveProject(draft, 'Another version')
    expect(copy.id).not.toBe(first.id)
    expect(await listProjects()).toHaveLength(2)
    await deleteProject(first.id)
    await expect(readProject(first.id)).rejects.toThrow('no longer exists')
    expect(await listProjects()).toEqual([copy])
  })

  it('does not overwrite a newer revision or recreate a deleted project', async () => {
    const draft = edit()
    const first = await saveProject(draft, 'First')
    await saveProject(draft, 'From another tab', first)
    await expect(saveProject(draft, 'Stale edit', first)).rejects.toThrow('another tab')
    expect((await readProject(first.id)).summary.name).toBe('From another tab')
    await deleteProject(first.id)
    await expect(saveProject(draft, 'Deleted', first)).rejects.toThrow('another tab')
    expect(await listProjects()).toEqual([])
  })

  it('rolls back metadata and preserves the last saved bytes when writing content fails', async () => {
    const first = await saveProject(edit(), 'Original')
    const originalPut = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof originalPut>) {
      if (this.name === 'contents') throw new DOMException('Quota exceeded', 'QuotaExceededError')
      return originalPut.apply(this, args)
    })
    await expect(saveProject({ ...edit(), file: file('new.pdf', 'new bytes') }, 'Changed', first)).rejects.toThrow('Quota exceeded')
    const saved = await readProject(first.id)
    expect(saved.summary).toEqual(first)
    expect(await saved.content.file.blob.text()).toBe('original PDF bytes')
    expect(projectError(new DOMException('Quota exceeded', 'QuotaExceededError'))).toContain('Browser storage is full')
  })

  it('reports unavailable storage and invalid names without claiming success', async () => {
    await expect(saveProject(edit(), ' ')).rejects.toThrow('name')
    expect(await listProjects()).toEqual([])
    vi.stubGlobal('indexedDB', undefined)
    await expect(listProjects()).rejects.toThrow('does not support')
    await expect(saveProject(edit(), 'Draft')).rejects.toThrow('does not support')
  })
})

describe('Copy between PDFs projects', () => {
  const box = { page: 1, x: 25, y: 35, width: 75, height: 20 }
  const other = () => file('other.pdf', 'other PDF bytes')
  function withCopies(): ProjectDraft<'copy-pdf'> {
    const draft: ProjectDraft<'copy-pdf'> = { ...edit(), tool: 'copy-pdf' }
    const source = other()
    draft.state.elements.push(
      { id: 'from-other', type: 'region', ...box, sourcePage: 2, copy: true, sourceFile: source, source: { x: 10, y: 20, width: 150, height: 40 } },
      { id: 'from-other-again', type: 'region', ...box, page: 2, sourcePage: 1, copy: true, rotation: 90, sourceFile: source, source: { x: 0, y: 0, width: 40, height: 150 } },
      { id: 'local-copy', type: 'region', ...box, sourcePage: 2, copy: true, source: { x: 10, y: 20, width: 150, height: 40 } },
    )
    return draft
  }

  it('stores each other PDF once and restores the same file object for every region that copies from it', async () => {
    const draft = withCopies()
    rememberPdfPassword(draft.state.elements[1].type === 'region' ? draft.state.elements[1].sourceFile! : draft.file, 'never-persist-this')
    const content = structuredClone(serializeProject(draft))
    expect(content.sources).toHaveLength(1)
    expect(content.tool === 'copy-pdf' && content.state.elements.slice(1).map((el) => 'sourceDocument' in el ? el.sourceDocument : undefined)).toEqual([0, 0, undefined])
    expect(content.tool === 'copy-pdf' && content.state.elements.some((el) => 'sourceFile' in el)).toBe(false)
    const restored = restoreProject(content)
    if (restored.draft.tool !== 'copy-pdf') throw new Error('Wrong tool')
    const [, first, second, local] = restored.draft.state.elements
    if (first.type !== 'region' || second.type !== 'region' || local.type !== 'region') throw new Error('Wrong elements')
    expect(first.sourceFile).toBeInstanceOf(File)
    expect(first.sourceFile).toBe(second.sourceFile)
    expect(first.sourceFile!.name).toBe('other.pdf')
    expect(await first.sourceFile!.text()).toBe('other PDF bytes')
    expect(pdfPassword(first.sourceFile!)).toBe('')
    expect(local.sourceFile).toBeUndefined()
    expect(projectFingerprint(restored.draft.state)).toBe(projectFingerprint(draft.state))
    const saved = await saveProject(draft, 'With copies')
    expect(saved.size).toBe(draft.file.size + 'other PDF bytes'.length)
    expect((await readProject(saved.id)).content.sources).toHaveLength(1)
    restored.dispose()
  })

  it('accepts Edit projects without other PDFs, refuses Edit projects that refer to one, and rejects copies that name a missing or uncopied source', () => {
    const content = serializeProject(withCopies())
    if (content.tool !== 'copy-pdf') throw new Error('Wrong tool')
    expect(() => validateProject(content)).not.toThrow()
    // Edit works on one PDF; the same content saved as an Edit project is not valid.
    expect(() => validateProject({ ...content, tool: 'edit' })).toThrow('damaged')
    const { sources: _sources, ...older } = serializeProject(edit())
    expect(() => validateProject(older)).not.toThrow()
    const previous = restoreProject(older)
    if (previous.draft.tool !== 'edit') throw new Error('Wrong tool')
    expect(previous.draft.state.elements).toHaveLength(1)
    previous.dispose()
    const copied = content.state.elements[1]
    for (const patch of [{ sourceDocument: 1 }, { sourceDocument: -1 }, { sourceDocument: 0.5 }, { sourceDocument: '0' }, { sourceDocument: 0, copy: undefined }, { sourceDocument: 0, copy: false }]) {
      expect(() => validateProject({ ...content, state: { ...content.state, elements: [{ ...copied, ...patch }] } })).toThrow('damaged')
    }
    expect(() => validateProject({ ...content, sources: [{ blob: 'nope' }] })).toThrow('damaged')
    expect(() => validateProject({ ...content, sources: undefined })).toThrow('damaged')
  })

  it('checks pages of the other PDF against that PDF, not the edited one', () => {
    const draft = withCopies()
    const source = draft.state.elements[1].type === 'region' ? draft.state.elements[1].sourceFile! : draft.file
    expect(() => checkProjectPages(draft.state, 2)).not.toThrow()
    expect(() => checkProjectPages(draft.state, 1)).toThrow('damaged') // the local copy's source page 2
    expect(() => checkSourcePages(draft.state.elements, source, 2)).not.toThrow()
    expect(() => checkSourcePages(draft.state.elements, source, 1)).toThrow('damaged')
    expect(() => checkSourcePages(draft.state.elements, other(), 1)).not.toThrow()
  })
})

describe('document editing projects', () => {
  const states: Pick<import('./projects').ProjectStates, 'forms' | 'form-builder' | 'redact' | 'bookmarks' | 'metadata' | 'stamps'> = {
    forms: { values: { name: 'Unfinished answer', checkbox: true, radio: '' }, flatten: true, page: 2 },
    'form-builder': { items: [
      { id: 'new', type: 'choice', page: 2, x: 10, y: 20, width: 120, height: 25, name: '', label: '', required: true, multiline: false, maxLength: null, options: ['One', ''], editable: true, option: '' },
      { id: 'deleted', kind: 'removed', fieldId: 'field-0', name: 'Old field' },
    ], tool: 'choice', page: 2 },
    redact: { areas: [{ id: 'area', page: 2, x: 10, y: 20, width: NaN, height: 30 }], dpi: 300, page: 2 },
    bookmarks: { entries: [{ id: 'bookmark', sourceId: 'existing', title: '', page: null, level: 0 }], page: 2, original: true },
    metadata: { changes: { title: '', author: null, subject: 'Draft' }, clearAll: true, page: 2 },
    stamps: { spec: '1-', numbersOn: false, watermarkOn: true,
      numbers: { position: 'bottom-center', family: 'sans', size: NaN, margin: 24, color: '#000000', start: 4, mode: 'selected', format: 'number' },
      watermark: { position: 'center', family: 'serif', size: 48, margin: 24, color: '#000000', text: '', opacity: 0.5, rotation: -30 },
      imageOn: true, image: { position: 'top-right', width: NaN, margin: 12, opacity: 0.4, rotation: 15 }, imageFile: null, page: 2 },
  }
  for (const tool of Object.keys(states) as (keyof typeof states)[]) {
    it(`persists and restores unfinished ${tool} work without passwords or output PDFs`, async () => {
      const draft = { tool, file: file(), state: states[tool] } as ProjectDraft
      rememberPdfPassword(draft.file, 'not-saved')
      const summary = await saveProject(draft, 'Unfinished')
      const stored = await readProject(summary.id)
      const restored = restoreProject(stored.content)
      expect(restored.draft.state).toEqual(states[tool])
      expect(restored.draft.tool).toBe(tool)
      expect(await restored.draft.file.text()).toBe('original PDF bytes')
      expect(pdfPassword(restored.draft.file)).toBe('')
      expect(stored.content.images).toEqual([])
      expect(JSON.stringify(stored)).not.toContain('not-saved')
      expect(() => checkProjectPages(restored.draft.state, 1)).toThrow('damaged')
      expect(() => checkProjectPages(restored.draft.state, 2)).not.toThrow()
      expect(() => validateProject({ ...stored.content, state: { ...stored.content.state, page: 0 } })).toThrow('damaged')
      restored.dispose()
    })
  }

  it('keeps an image watermark picture with the project and opens projects saved before image watermarks', async () => {
    const logo = new File(['png bytes'], 'logo.png', { type: 'image/png', lastModified: 5 })
    const state = { ...states.stamps, imageFile: logo }
    const summary = await saveProject({ tool: 'stamps', file: file(), state }, 'With logo')
    const stored = await readProject(summary.id)
    expect(stored.content.images).toHaveLength(1)
    expect(stored.content.state).toMatchObject({ imageFile: 0 })
    const restored = restoreProject(stored.content)
    const restoredState = restored.draft.state as typeof state
    expect(await restoredState.imageFile!.text()).toBe('png bytes')
    expect(restoredState.imageFile!.name).toBe('logo.png')
    expect(projectFingerprint(restoredState)).toBe(projectFingerprint(state))
    restored.dispose()

    const { imageOn: _on, image: _image, imageFile: _file, ...older } = states.stamps
    const legacy = restoreProject({ ...serializeProject({ tool: 'stamps', file: file(), state: states.stamps }), state: older } as ProjectContent)
    expect(legacy.draft.state).toEqual({ ...states.stamps, imageOn: false, image: DEFAULT_IMAGE_WATERMARK, imageFile: null })
    const content = serializeProject({ tool: 'stamps', file: file(), state })
    expect(() => validateProject({ ...content, state: { ...content.state, imageFile: 1 } } as ProjectContent)).toThrow('damaged')
    expect(() => validateProject({ ...content, state: { ...content.state, image: { ...states.stamps.image, position: 'middle' } } } as unknown as ProjectContent)).toThrow('damaged')
  })

  it('rejects malformed document drafts while accepting unfinished user input', () => {
    const corrupt: Record<keyof typeof states, object> = {
      forms: { values: { bad: {} } }, 'form-builder': { items: [{ id: 'bad', type: 'text', page: 1 }] },
      redact: { areas: [{ id: 'bad', page: 1, x: '10', y: 0, width: 20, height: 20 }] },
      bookmarks: { entries: [{ id: 'bad', page: 1, level: -1, title: '', sourceId: null }] },
      metadata: { changes: { title: { bad: true } } }, stamps: { numbers: null },
    }
    for (const tool of Object.keys(states) as (keyof typeof states)[]) {
      const content = serializeProject({ tool, file: file(), state: states[tool] } as ProjectDraft)
      expect(() => validateProject({ ...content, state: { ...content.state, ...corrupt[tool] } })).toThrow('damaged')
    }
  })
})
