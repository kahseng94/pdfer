import { CssPreview } from './CssPreview'
import { FontPairing, FontPreview } from './TypePreview'

export const panels = { 'font-pairing': FontPairing, 'font-inspector': FontPreview }
const cssTools = [
  'css-pattern-generator',
  'css-noise-generator',
  'gradient-generator',
  'css-shadow',
  'border-radius',
  'text-shadow-generator',
  'glassmorphism-generator',
  'neumorphism-generator',
  'neo-brutalism-generator',
  'css-button-generator',
  'css-blob-generator',
]
export const previews = Object.fromEntries(cssTools.map((slug) => [slug, CssPreview]))
