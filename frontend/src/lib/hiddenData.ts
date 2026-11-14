// What Remove hidden data finds and removes, and the attachments a PDF carries.

export type SanitizeCategory = 'scripts' | 'external' | 'links' | 'attachments' | 'comments' | 'metadata'
export type SanitizeCounts = Record<SanitizeCategory, number>
export type SanitizeScan = { counts: SanitizeCounts; attachments: string[] }
export type SanitizeReport = { before: SanitizeCounts; after: SanitizeCounts }

export const SANITIZE_CATEGORIES: { id: SanitizeCategory; label: string; hint: string; unit: [string, string]; preset: boolean }[] = [
  { id: 'scripts', label: 'Scripts and automatic actions', hint: 'JavaScript, actions that run when the file or a page opens, and XFA form data', unit: ['script or automatic action', 'scripts and automatic actions'], preset: true },
  { id: 'external', label: 'Actions that open files or send data', hint: 'Launching programs, opening other files, and submitting form data', unit: ['action that opens files or sends data', 'actions that open files or send data'], preset: true },
  { id: 'attachments', label: 'Attached files', hint: 'Files embedded in the document or in comments', unit: ['attached file', 'attached files'], preset: true },
  { id: 'metadata', label: 'Metadata and private app data', hint: 'Title, author and other document properties, image metadata, thumbnails and editing data', unit: ['metadata item', 'metadata items'], preset: true },
  { id: 'links', label: 'Web links', hint: 'Links to websites; the linked text stays', unit: ['web link', 'web links'], preset: false },
  { id: 'comments', label: 'Comments and markup', hint: 'Notes, highlights, drawings and stamps added as comments', unit: ['comment', 'comments'], preset: false },
]

export const DEFAULT_SANITIZE = SANITIZE_CATEGORIES.filter((category) => category.preset).map((category) => category.id)

export function countLabel(category: SanitizeCategory, count: number) {
  const { unit } = SANITIZE_CATEGORIES.find((item) => item.id === category)!
  return `${count} ${count === 1 ? unit[0] : unit[1]}`
}

export type Attachment = {
  id: string
  name: string
  description: string | null
  /** The page of the comment it is attached to, or null for the document. */
  page: number | null
  size: number | null
  /** False when the file spec points outside the PDF. */
  readable: boolean
  mimeType: string | null
  created: string | null
  modified: string | null
}
export type AttachmentList = { attachments: Attachment[] }
export type NewAttachment = { id: string; file: File; description: string }

export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024
export const MAX_ADDED_BYTES = 250 * 1024 * 1024
export const MAX_ADDED_FILES = 50
export const MAX_DESCRIPTION = 500

/** Why these files can't be attached in one go, or null. */
export function addedProblem(added: readonly NewAttachment[]): string | null {
  if (added.length > MAX_ADDED_FILES) return `Attach at most ${MAX_ADDED_FILES} files at a time.`
  const big = added.find((item) => item.file.size > MAX_ATTACHMENT_BYTES)
  if (big) return `${big.file.name} is larger than 100 MB.`
  if (added.reduce((total, item) => total + item.file.size, 0) > MAX_ADDED_BYTES) return 'Attach at most 250 MB of files at a time.'
  return null
}

function isCounts(value: unknown): value is SanitizeCounts {
  return !!value && typeof value === 'object'
    && SANITIZE_CATEGORIES.every(({ id }) => Number.isInteger((value as Record<string, unknown>)[id]))
}

/** The `X-Sanitize-Report` header, or null when it is missing or malformed. */
export function parseSanitizeReport(header: string | null): SanitizeReport | null {
  try {
    const value = header ? JSON.parse(header) as Partial<SanitizeReport> : null
    return value && isCounts(value.before) && isCounts(value.after) ? { before: value.before, after: value.after } : null
  } catch {
    return null
  }
}
