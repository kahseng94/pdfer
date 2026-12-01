// The app's tabs, and which of them can open a file another one made.

import { FILE_KINDS, type FileKind } from './files'

export const TOOLS = [
  { id: 'home', label: 'Home', takes: null },
  { id: 'merge', label: 'Merge', takes: 'pdf' },
  { id: 'split', label: 'Split', takes: 'pdf' },
  { id: 'organize', label: 'Organize', takes: 'pdf' },
  { id: 'impose', label: 'Booklet & N-up', takes: 'pdf' },
  { id: 'bookmarks', label: 'Bookmarks', takes: 'pdf' },
  { id: 'metadata', label: 'Metadata', takes: 'pdf' },
  { id: 'inspect', label: 'PDF inspector', takes: 'pdf' },
  { id: 'attachments', label: 'Attachments', takes: 'pdf' },
  { id: 'text', label: 'Search & text', takes: 'pdf' },
  { id: 'present', label: 'Present PDF', takes: 'pdf' },
  { id: 'compare', label: 'Compare PDFs', takes: 'pdf' },
  { id: 'ocr', label: 'OCR', takes: 'pdf' },
  { id: 'edit', label: 'Edit', takes: 'pdf' },
  { id: 'copy-pdf', label: 'Copy between PDFs', takes: 'pdf' },
  { id: 'forms', label: 'Fill forms', takes: 'pdf' },
  { id: 'form-builder', label: 'Create form', takes: 'pdf' },
  { id: 'redact', label: 'Redact', takes: 'pdf' },
  { id: 'signatures', label: 'Signatures', takes: 'pdf' },
  { id: 'digital-sign', label: 'Sign with certificate', takes: 'pdf' },
  { id: 'stamps', label: 'Numbers & watermarks', takes: 'pdf' },
  { id: 'compress', label: 'Compress', takes: 'compressible' },
  { id: 'pdf-images', label: 'PDF to images', takes: 'pdf' },
  { id: 'embedded-images', label: 'Extract embedded images', takes: 'pdf' },
  { id: 'pdf-tables', label: 'PDF tables', takes: 'pdf' },
  { id: 'sanitize', label: 'Remove hidden data', takes: 'pdf' },
  { id: 'passwords', label: 'Passwords', takes: 'pdf' },
  { id: 'workflows', label: 'Workflows', takes: 'pdf' },
  { id: 'word', label: 'Word to PDF', takes: 'word' },
  { id: 'excel', label: 'Excel to PDF', takes: 'excel' },
  { id: 'powerpoint', label: 'PowerPoint to PDF', takes: 'powerpoint' },
  { id: 'html-pdf', label: 'HTML to PDF', takes: 'html' },
  { id: 'png', label: 'PNG to PDF', takes: 'png' },
  { id: 'jpg', label: 'JPG to PDF', takes: 'jpg' },
  { id: 'images', label: 'Images to PDF', takes: 'image' },
  { id: 'sheet-view', label: 'View spreadsheet', takes: 'sheet' },
  { id: 'excel-csv', label: 'Excel to CSV', takes: 'xlsx' },
  { id: 'csv-excel', label: 'CSV to Excel', takes: 'csv' },
  { id: 'markdown', label: 'Markdown editor', takes: 'markdown' },
  { id: 'photo-resize', label: 'Resize photos', takes: 'photo' },
  { id: 'photo-crop', label: 'Crop photo', takes: 'photo' },
  { id: 'photo-rotate', label: 'Rotate & flip', takes: 'photo' },
  { id: 'photo-convert', label: 'Convert images', takes: 'convertible-photo' },
  { id: 'photo-adjust', label: 'Adjust photo', takes: 'photo' },
  { id: 'photo-info', label: 'Photo details', takes: 'photo' },
  { id: 'photo', label: 'Passport photo', takes: 'image' },
  { id: 'developer', label: 'Developer tools', takes: null },
  { id: 'catalog', label: 'Tool library', takes: null },
] as const satisfies readonly { id: string; label: string; takes: FileKind | null }[]

export type Tool = (typeof TOOLS)[number]
export type ToolId = Tool['id']

export const TOOL_IDS = TOOLS.map((t) => t.id)

/** The tools other than `from` that take `file`, in tab order. */
export function targetsFor(file: File, from: ToolId): Tool[] {
  return TOOLS.filter((t) => t.id !== from && t.takes !== null && FILE_KINDS[t.takes].is(file))
}
