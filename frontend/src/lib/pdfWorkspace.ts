import { createContext } from 'react'

/** Present only when a PDF tool is editing a revision inside Studio. */
export const PdfWorkspaceContext = createContext<{
  apply: (file: File) => void
  replace: (file: File) => void
  result: (file: File, available: boolean) => void
} | null>(null)
