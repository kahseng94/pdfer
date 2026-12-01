import { BusinessDocument } from './BusinessDocument'
import { documents } from './documentTypes'

export const panels = Object.fromEntries(
  documents.map((config) => [
    config.id,
    ({ active }: { active: boolean }) => <BusinessDocument config={config} active={active} />,
  ]),
)
