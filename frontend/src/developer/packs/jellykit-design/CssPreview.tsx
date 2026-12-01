import { useState, type CSSProperties } from 'react'
import type { DevOutput } from '../../types'

type Sample = {
  kind: string
  label: string
  styles: Record<string, string>
  hover: Record<string, string>
  active: Record<string, string>
}
const properties = new Set([
  'backgroundColor',
  'backgroundImage',
  'backgroundSize',
  'borderRadius',
  'boxShadow',
  'textShadow',
  'color',
  'backdropFilter',
  'border',
  'borderColor',
  'transition',
  'transform',
  'display',
  'alignItems',
  'justifyContent',
  'font',
  'fontWeight',
  'padding',
  'cursor',
  'aspectRatio',
])
function styles(values: Record<string, string>): CSSProperties {
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => {
      if (!properties.has(key) || typeof value !== 'string' || value.length > 6000) return false
      if (/url\s*\(/i.test(value))
        return key === 'backgroundImage' && /^url\("data:image\/svg\+xml,[^"]+"\)$/i.test(value)
      return true
    }),
  )
}
export function CssPreview({ output }: { output: DevOutput }) {
  const [hovered, setHovered] = useState(false),
    [pressed, setPressed] = useState(false)
  const sample = (output as DevOutput & { cssPreview?: Sample }).cssPreview
  if (!sample) return null
  const appearance = {
    ...styles(sample.styles),
    ...(hovered ? styles(sample.hover) : {}),
    ...(pressed ? styles(sample.active) : {}),
  }
  if (sample.kind === 'surface')
    return (
      <div
        aria-label="Live CSS preview"
        role="img"
        className="h-40 w-full rounded border border-zinc-200"
        style={appearance}
      />
    )
  const stage: CSSProperties =
    sample.kind === 'glass'
      ? {
          backgroundImage:
            'radial-gradient(circle at 36% 35%, #f2ac62 0 18%, transparent 18.5%), linear-gradient(55deg, #335a79 20%, #a5c4a7 65%, #cd8269 66%)',
        }
      : sample.kind === 'soft'
        ? { backgroundColor: sample.styles.backgroundColor }
        : { backgroundColor: '#edf0ef' }
  return (
    <section
      aria-label="Live CSS preview"
      className="flex min-h-44 w-full items-center justify-center overflow-hidden rounded border border-zinc-200 p-8"
      style={stage}
    >
      {sample.kind === 'button' ? (
        <button
          type="button"
          onPointerEnter={() => setHovered(true)}
          onPointerLeave={() => {
            setHovered(false)
            setPressed(false)
          }}
          onFocus={() => setHovered(true)}
          onBlur={() => {
            setHovered(false)
            setPressed(false)
          }}
          onPointerDown={() => setPressed(true)}
          onPointerUp={() => setPressed(false)}
          onPointerCancel={() => setPressed(false)}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') setPressed(true)
          }}
          onKeyUp={() => setPressed(false)}
          style={appearance}
        >
          {sample.label}
        </button>
      ) : sample.kind === 'text' ? (
        <span style={appearance} className="break-words text-center text-4xl font-semibold">
          {sample.label}
        </span>
      ) : (
        <div
          style={appearance}
          aria-label={sample.label}
          role="img"
          className={sample.kind === 'blob' ? 'h-28 w-28' : 'h-24 w-44'}
        />
      )}
    </section>
  )
}
