export type PdfPermissions = { printing: boolean; copying: boolean; editing: boolean }

export type PdfInspection = {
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
