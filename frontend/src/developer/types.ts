import type { ComponentType } from 'react'

export type Field = {
  key: string
  label: string
  kind: string
  default: string
  options: string[]
  accept: string
  hint: string
}
export type DevTool = {
  id: string
  name: string
  group: string
  fields: Field[]
  action: string
  hint: string
  live: boolean
  refresh: number
}
export type DevOutput = {
  text?: string
  columns?: string[]
  rows?: (string | number | null)[][]
  tree?: unknown
  image?: string
  file?: File
}
export type FormValues = Record<string, string>
export type Runner = (
  values: FormValues,
  files: File[],
  signal: AbortSignal,
) => DevOutput | Promise<DevOutput>
export type ClientPack = {
  previews?: Record<string, ComponentType<{ output: DevOutput }>>
  runners?: Record<string, Runner>
  panels?: Record<string, ComponentType<{ active: boolean }>>
}
export const packs = Object.values(import.meta.glob<ClientPack>('./packs/*/client.tsx', { eager: true }))
export const previews = Object.assign({}, ...packs.map((p) => p.previews)) as NonNullable<
  ClientPack['previews']
>
export const runners = Object.assign({}, ...packs.map((p) => p.runners)) as Record<string, Runner>
export const panels = Object.assign({}, ...packs.map((p) => p.panels)) as NonNullable<ClientPack['panels']>

async function runTool(
  library: 'developer' | 'catalog',
  id: string,
  values: FormValues,
  files: File[],
  signal: AbortSignal,
): Promise<DevOutput> {
  const body = new FormData()
  body.set('values', JSON.stringify(values))
  files.forEach((file) => body.append('files', file, file.webkitRelativePath || file.name))
  const response = await fetch('/api/' + library + '/' + encodeURIComponent(id), {
    method: 'POST',
    body,
    signal,
  })
  if (!response.ok) {
    const message = await response.json().catch(() => ({}))
    throw new Error(
      typeof message.detail === 'string' ? message.detail : 'Request failed (HTTP ' + response.status + ').',
    )
  }
  const disposition = response.headers.get('content-disposition')
  if (!disposition) return response.json()
  const name = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  const blob = await response.blob()
  return { file: new File([blob], name ? decodeURIComponent(name) : 'download', { type: blob.type }) }
}

export function runRemote(id: string, values: FormValues, files: File[], signal: AbortSignal) {
  return runTool('developer', id, values, files, signal)
}

export function runCatalog(id: string, values: FormValues, files: File[], signal: AbortSignal) {
  return runTool('catalog', id, values, files, signal)
}
