import { TypePreview, SpacePreview } from './ScalePreview'
import { SvgWorkspace } from './SvgWorkspace'

export const panels = Object.fromEntries(
  ['svg-tools', 'svg-to-png', 'svg-optimizer'].map((slug) => [
    slug,
    ({ active }: { active: boolean }) => <SvgWorkspace active={active} slug={slug} />,
  ]),
)
export const previews = { 'type-scale': TypePreview, 'spacing-calculator': SpacePreview }
