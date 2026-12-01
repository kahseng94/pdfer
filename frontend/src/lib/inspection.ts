export type PdfPermissions = { printing: boolean; copying: boolean; editing: boolean }

export type PdfInspection = {
  attachments?: import('./hiddenData').Attachment[]
  dimensions?: { page: number; width: number; height: number; paper: string; rotation: number; unit: number; orientation: string; boxes: Record<string, number[]>; boxDefaults?: Record<string, string> }[]
  headerVersion: string
  catalogVersion: string | null
  encrypted: boolean
  encryptionBits: number | null
  tagged: boolean
  structureTree: boolean
  linearized: boolean
  fileSize: number
  sizes: Record<string, number>
  pages: { page: number; bytes: number; withResources: number }[]
  fonts: { name: string; type: string; embedded: boolean; page: number }[]
  images: { id: string; page: number; width: number; height: number; color: string }[]
  colors: Record<string, number>
  declaredColors: string[]
  annotations: Record<string, number>
}
